import { invoke } from "@tauri-apps/api/core";
import { useCallback, useEffect, useRef, useState } from "react";
import { readOnSnapshot, useFrontState } from "../shell/state";
import { canvasGeometry } from "./geometry";
import {
  type CanvasSplit,
  type Edge,
  fitSplit,
  insertSplit,
  readLayouts,
  reconcileSplit,
  tileSplit,
} from "./layout";
import { type CanvasPane, paneSource, type TerminalCanvas } from "./model";

export function useCanvases() {
  const [canvases, setCanvases] = useFrontState<Record<string, TerminalCanvas>>(
    "canvas.terminals",
    {},
  );
  const [refreshes, setRefreshes] = useState<Record<string, number>>({});
  const [layouts, setLayouts] = useFrontState<Record<string, CanvasSplit>>("canvas.layouts", () => {
    try {
      return readLayouts(JSON.parse(localStorage.getItem("totex.canvas.layouts") ?? "{}"));
    } catch {
      return {};
    }
  });
  useEffect(() => {
    try {
      localStorage.setItem("totex.canvas.layouts", JSON.stringify(layouts));
    } catch {}
  }, [layouts]);
  const current = useRef(canvases);
  // A read can be retried after a failed save. Acknowledge only revisions actually accepted.
  const read = useCallback(() => {
    const known = Object.fromEntries(
      Object.values(current.current).map(({ id, revision }) => [id, revision]),
    );
    return invoke<TerminalCanvas[]>("canvas_read", { known });
  }, []);
  const saves = useRef(new Map<string, () => Promise<boolean>>());
  const queue = useRef(Promise.resolve());
  const opened = useRef(new Map<string, Promise<void>>());
  const closedDuringPoll = useRef(new Set<string>());
  const [error, setError] = useState<string | null>(null);
  useEffect(
    () =>
      readOnSnapshot("canvas.terminals", async () => {
        await queue.current.catch(() => undefined);
        return current.current;
      }),
    [],
  );
  const accept = useCallback(async (next: TerminalCanvas) => {
    const was = current.current[next.id];
    if (was && was.revision >= next.revision) return;
    for (const pane of was?.panes ?? []) {
      const replacement = next.panes.find((one) => one.id === pane.id);
      if (replacement && paneSource(replacement) === paneSource(pane)) continue;
      if ((await saves.current.get(`${next.id}/${pane.id}`)?.()) === false)
        throw new Error("Save the edited file before replacing this pane.");
    }
    // A write or close may have finished while a file was saving. The next poll
    // will retry any outstanding revision against the new set of panes.
    if (current.current[next.id] !== was) return;
    const beforeIds = was?.panes.map((pane) => pane.id) ?? [];
    const afterIds = next.panes.map((pane) => pane.id);
    const removed = beforeIds.some((id) => !afterIds.includes(id));
    const element = removed
      ? document.querySelector(`[data-session-canvas="${CSS.escape(next.id)}"]`)
      : null;
    const geometry = element ? canvasGeometry(element) : null;
    current.current = { ...current.current, [next.id]: next };
    setCanvases(current.current);
    setLayouts((before) => {
      // Deletion closes one split; it must not retile the remaining pane count.
      const source =
        before[next.id] ?? (removed ? tileSplit(beforeIds, geometry?.aspect ?? 1) : null);
      if (!source) return before;
      const tree = reconcileSplit(
        geometry ? fitSplit(source, geometry.panes) : source,
        beforeIds,
        afterIds,
      );
      const updated = { ...before };
      if (tree) updated[next.id] = tree;
      else delete updated[next.id];
      return updated;
    });
  }, []);
  useEffect(() => {
    let live = true;
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      try {
        closedDuringPoll.current.clear();
        const all = await read();
        if (!live) return;
        // A blocked save belongs to one canvas. Still apply the other revisions.
        const updates = all.filter((next) => !closedDuringPoll.current.has(next.id));
        if (updates.length) {
          const results = await Promise.allSettled(updates.map(accept));
          const failure = results.find((result) => result.status === "rejected");
          if (failure) throw failure.reason;
          if (live) setError(null);
        }
      } catch (failure) {
        if (live) setError(String(failure));
      }
      if (live) timer = setTimeout(poll, 750);
    };
    void poll();
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [accept, read]);

  const change = useCallback(
    (
      id: string,
      update: (panes: CanvasPane[]) => CanvasPane[],
      placement?: { source: string; edge: Edge; target?: string },
      terminalId?: string,
    ) => {
      const operation = queue.current
        .catch(() => undefined)
        .then(async () => {
          await opened.current.get(id);
          // A file can be opened before the first poll has restored the agent's canvas.
          const pending = (await read()).find((next) => next.id === id);
          if (pending) await accept(pending);
          const was = current.current[id] ?? { id, revision: 0, panes: [] };
          const panes = update(was.panes);
          const element = document.querySelector(`[data-session-canvas="${CSS.escape(id)}"]`);
          const geometry = placement && element ? canvasGeometry(element) : null;
          // Save first; a failed save never removes a file from the canonical canvas.
          for (const pane of was.panes) {
            const next = panes.find((one) => one.id === pane.id);
            if (next && paneSource(next) === paneSource(pane)) continue;
            if ((await saves.current.get(`${id}/${pane.id}`)?.()) === false)
              throw new Error("Save the edited file before removing this pane.");
          }
          const next = await invoke<TerminalCanvas>("canvas_write", {
            id: "__TOTEX_BROWSER_CANVAS__" in window ? id : (terminalId ?? id),
            panes,
            revision: was.revision,
          });
          await accept(next);
          if (placement)
            setLayouts((before) => {
              const ids = was.panes.map((pane) => pane.id);
              const tree = before[id]
                ? reconcileSplit(before[id], [], ids)
                : tileSplit(ids, geometry?.aspect ?? 1);
              const placed = insertSplit(
                tree && geometry ? fitSplit(tree, geometry.panes) : tree,
                placement.source,
                placement.edge,
                placement.target,
              );
              const latest = reconcileSplit(
                placed,
                [],
                (current.current[id]?.panes ?? []).map((pane) => pane.id),
              );
              return latest ? { ...before, [id]: latest } : before;
            });
          setError(null);
        });
      queue.current = operation;
      void operation.catch((failure) => setError(String(failure)));
      return operation;
    },
    [accept, read],
  );
  const arrange = useCallback((id: string, panes: CanvasPane[], tree: CanvasSplit) => {
    // A newer revision may have replaced the panes since the drag began.
    if (current.current[id]?.panes !== panes) return;
    setLayouts((before) => ({ ...before, [id]: tree }));
  }, []);
  const registerSave = useCallback((key: string, save: () => Promise<boolean>) => {
    saves.current.set(key, save);
    return () => {
      saves.current.delete(key);
    };
  }, []);
  const saveSession = useCallback(async (id: string, paneId?: string) => {
    setError(null);
    try {
      await queue.current.catch(() => undefined);
      for (const pane of current.current[id]?.panes ?? []) {
        if (paneId !== undefined && pane.id !== paneId) continue;
        if ((await saves.current.get(`${id}/${pane.id}`)?.()) === false)
          throw new Error("Save the canvas's edited files before continuing.");
      }
      return true;
    } catch (failure) {
      setError(String(failure));
      return false;
    }
  }, []);
  const refresh = useCallback(
    async (id: string) => {
      if (await saveSession(id)) {
        setRefreshes((before) => ({ ...before, [id]: (before[id] ?? 0) + 1 }));
        setError(null);
      }
    },
    [saveSession],
  );
  const open = useCallback((id: string, cwd: string) => {
    const pending = opened.current.get(id);
    if (pending) return pending;
    const opening = invoke<void>("canvas_open", { id, cwd }).catch((failure) => {
      opened.current.delete(id);
      setError(String(failure));
      throw failure;
    });
    opened.current.set(id, opening);
    return opening;
  }, []);
  const close = useCallback(
    async (id: string) => {
      await opened.current.get(id);
      if (!(await saveSession(id)))
        throw new Error("Save the edited files before closing this canvas.");
      await invoke("canvas_close", { id });
      closedDuringPoll.current.add(id);
      opened.current.delete(id);
      const remaining = { ...current.current };
      delete remaining[id];
      current.current = remaining;
      setCanvases(remaining);
      setLayouts((before) => {
        const next = { ...before };
        delete next[id];
        return next;
      });
    },
    [saveSession],
  );
  return {
    open,
    close,
    canvases,
    refreshes,
    refresh,
    layouts,
    arrange,
    change,
    registerSave,
    saveSession,
    error,
    clearError: () => setError(null),
  };
}
