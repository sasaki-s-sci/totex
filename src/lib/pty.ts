import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import type { IWindowsPty } from "@xterm/xterm";

import { reserveSessionIds, type Session, sessionMeta } from "./session";

export type Said = {
  id: string;
  data: string;
  /**
   * A terminal listens before asking for the backlog, so a run landing between arrives twice; `seq`
   * against `upto` says which.
   */
  seq: number;
};

type ShellView = { say: (output: Said) => void; ended: () => void };

// One native subscription per event per frontend. A session may have both a
// terminal and a viewer, but other sessions never need to handle its output.
function connect() {
  const views = new Map<string, Set<ShellView>>();
  const data = listen<Said>("pty:data", ({ payload }) => {
    for (const view of views.get(payload.id) ?? []) view.say(payload);
  });
  const exit = listen<string>("pty:exit", ({ payload }) => {
    for (const view of views.get(payload) ?? []) view.ended();
  });
  return {
    views,
    ready: Promise.all([data, exit]),
    close() {
      void Promise.allSettled([data.then((stop) => stop()), exit.then((stop) => stop())]);
    },
  };
}

let connection: ReturnType<typeof connect> | undefined;

export function watchShell(id: string, view: ShellView) {
  connection ??= connect();
  const stream = connection;
  const group = stream.views.get(id) ?? new Set<ShellView>();
  stream.views.set(id, group);
  group.add(view);
  return {
    ready: stream.ready,
    stop() {
      if (!group.delete(view) || group.size) return;
      stream.views.delete(id);
      if (stream.views.size) return;
      connection = undefined;
      stream.close();
    },
  };
}

export type Running = {
  id: string;
  cwd: string;
  rows: number;
  cols: number;
  meta: string | null;
};

export type Held = {
  text: string;
  upto: number;
  windowsPty?: IWindowsPty;
};

const ROWS = 24;
const COLS = 80;

const started = new Map<string, Promise<void>>();
const ended = new Set<string>();
const stopping = new Map<string, Promise<void>>();
const sizes = new Map<string, { rows: number; cols: number; sent: Promise<void> }>();

export function shellEnded(id: string): boolean {
  return ended.has(id) || stopping.has(id);
}

export function shellClosing(id: string): boolean {
  return stopping.has(id);
}

export function resumeShells(sessions: readonly Session[]): void {
  reserveSessionIds(sessions);
  for (const session of sessions) {
    if (!started.has(session.id)) started.set(session.id, Promise.resolve());
  }
}

/**
 * Called by the opener and by every terminal; a failed start is forgotten so the next asks again.
 */
export function startShell(session: Session): Promise<void> {
  if (shellEnded(session.id)) return Promise.reject(new Error("terminal has ended"));
  const already = started.get(session.id);
  if (already) return already;

  const starting = invoke<void>("pty_open", {
    id: session.id,
    cwd: session.cwd,
    rows: ROWS,
    cols: COLS,
    // Kept beside the process unread, so a window that forgot the session gets it back.
    meta: sessionMeta(session),
  })
    .then(() => {
      // A resize sent before startup may have reached no shell.
      sizes.delete(session.id);
    })
    .catch((cause) => {
      started.delete(session.id);
      throw cause;
    });

  started.set(session.id, starting);
  return starting;
}

export function runningShells(): Promise<Running[]> {
  return invoke<Running[]>("pty_sessions");
}

export function attachShell(id: string): Promise<Held | null> {
  return invoke<Held | null>("pty_attach", { id });
}

type Batch = { data: string; done: Promise<void>; settle: (sent: Promise<void>) => void };

/** Per session: whether a write is in flight, and what was typed while it was. */
const typing = new Map<string, Batch | null>();

/**
 * One write in flight per session, and whatever is typed meanwhile goes together as the next.
 * Separate invokes run concurrently on the host and can land out of order; gathering keeps the
 * order without a round trip per key.
 */
export function writeShell(id: string, data: string): Promise<void> {
  if (!typing.has(id)) {
    typing.set(id, null);
    return send(id, data);
  }
  let held = typing.get(id);
  if (!held) {
    let settle: Batch["settle"] = () => undefined;
    const done = new Promise<void>((resolve, reject) => {
      settle = (sent) => sent.then(resolve, reject);
    });
    held = { data: "", done, settle };
    typing.set(id, held);
  }
  held.data += data;
  return held.done;
}

function send(id: string, data: string): Promise<void> {
  const sent = invoke<void>("pty_write", { id, data });
  void sent
    .catch(() => undefined)
    .then(() => {
      const held = typing.get(id);
      if (!held) {
        typing.delete(id);
        return;
      }
      typing.set(id, null);
      held.settle(send(id, held.data));
    });
  return sent;
}

export function resizeShell(id: string, rows: number, cols: number): Promise<void> {
  // ConPTY repaints even an unchanged size; share this across the card and sidebar.
  const previous = sizes.get(id);
  if (previous?.rows === rows && previous.cols === cols) return previous.sent;
  const next = {
    rows,
    cols,
    sent: (previous?.sent ?? Promise.resolve())
      .catch(() => undefined)
      .then(() => {
        // Keep the host in order and skip sizes superseded during a drag.
        if (sizes.get(id) !== next) return;
        return invoke<void>("pty_resize", { id, rows, cols });
      })
      .catch((cause) => {
        if (sizes.get(id) === next) sizes.delete(id);
        throw cause;
      }),
  };
  sizes.set(id, next);
  return next.sent;
}

export function shellExited(id: string): void {
  ended.add(id);
  started.delete(id);
  sizes.delete(id);
}

export function endShell(id: string): Promise<void> {
  const pending = stopping.get(id);
  if (pending) return pending;
  if (ended.has(id)) return Promise.resolve();
  // A close must follow an in-flight open, or the terminal could appear after deletion.
  const starting = started.get(id);
  started.delete(id);
  const closing = Promise.resolve().then(async () => {
    let opened = false;
    if (starting)
      await starting.then(
        () => {
          opened = true;
        },
        () => undefined,
      );
    try {
      await invoke<void>("pty_close", { id });
      shellExited(id);
    } catch (cause) {
      if (ended.has(id)) return;
      if (starting && opened) started.set(id, starting);
      throw cause;
    } finally {
      stopping.delete(id);
    }
  });
  stopping.set(id, closing);
  return closing;
}
