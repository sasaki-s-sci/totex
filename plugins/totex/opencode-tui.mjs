import { execFile, spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";

import { createEffect, createRoot } from "solid-js";

const bridge = fileURLToPath(new URL("./bridge.mjs", import.meta.url));
const eventTypes = [
  "session.execution.started",
  "session.step.started",
  "session.retry.scheduled",
  "session.execution.succeeded",
  "session.execution.failed",
  "session.execution.interrupted",
  "permission.asked",
  "permission.replied",
  "form.created",
  "form.replied",
  "form.cancelled",
];

// The native reporter accepts the same status vocabulary from both OpenCode versions.
function statusEvent({ type, data }) {
  const { sessionID } = type === "form.created" ? data.form : data;
  const properties = { sessionID };
  switch (type) {
    case "session.execution.started":
    case "session.step.started":
    case "session.retry.scheduled":
      return {
        type: "session.status",
        properties: {
          sessionID,
          status: { type: type === "session.retry.scheduled" ? "retry" : "busy" },
        },
      };
    case "session.execution.succeeded":
      return { type: "session.idle", properties };
    case "session.execution.failed":
      return { type: "session.error", properties };
    case "session.execution.interrupted":
      return {
        type: "session.error",
        properties: { sessionID, error: { name: "MessageAbortedError" } },
      };
    case "permission.asked":
      return { type, properties: { sessionID, id: data.id } };
    case "permission.replied":
      return { type, properties: { sessionID, requestID: data.requestID } };
    case "form.created":
      return { type: "question.asked", properties: { sessionID, id: data.form.id } };
    case "form.replied":
    case "form.cancelled":
      return {
        type: type === "form.replied" ? "question.replied" : "question.rejected",
        properties: { sessionID, requestID: data.id },
      };
  }
}

function report(event, signal) {
  return new Promise((resolve) => {
    const child = execFile(
      "node",
      [bridge, "hook", "opencode"],
      { signal, timeout: 5000, windowsHide: true },
      resolve,
    );
    // The bridge can exit before reading its stdin if totex has closed.
    child.stdin.on("error", () => {});
    child.stdin.end(JSON.stringify(event));
  });
}

// One pipe per TUI. The native relay releases this terminal's binding when the pipe closes.
function bind(restore) {
  let child;
  let retry;
  let stopped = false;
  let current = null;
  let root = null;
  let confirmed;
  let ready = Promise.resolve(false);
  const acknowledgements = [];
  function send() {
    if (!child) {
      if (!current || stopped) return;
      clearTimeout(retry);
      child = spawn("node", [bridge, "bind", "opencode"], {
        stdio: ["pipe", "pipe", "ignore"],
        windowsHide: true,
      });
      child.on("error", () => {});
      child.stdin.on("error", () => {});
      createInterface({ input: child.stdout }).on("line", (line) => {
        acknowledgements.shift()?.(line === '{"ok":true}');
      });
      child.once("close", () => {
        child = undefined;
        confirmed = undefined;
        for (const acknowledge of acknowledgements.splice(0)) acknowledge(false);
        ready = Promise.resolve(false);
        if (current && !stopped) retry = setTimeout(send, 1000);
      });
    }
    const sent = current;
    ready = new Promise((resolve) => {
      acknowledgements.push((accepted) => {
        resolve(accepted);
        if (accepted && sent === current && root !== confirmed) {
          confirmed = root;
          if (root) void restore(root).catch(() => {});
        }
      });
    });
    child.stdin.write(`${current ?? '{"sessionID":null}'}\n`);
  }
  return {
    select(sessionID, family) {
      root = sessionID;
      const next = sessionID
        ? JSON.stringify({ sessionID, sessionIDs: [...new Set([sessionID, ...family])].sort() })
        : null;
      if (next !== current) {
        current = next;
        send();
      }
    },
    acknowledged: () => ready,
    close() {
      stopped = true;
      clearTimeout(retry);
      child?.stdin.end();
    },
  };
}

/** @satisfies {import("@opencode/plugin/tui").Plugin.Definition} */
export default {
  id: "totex",
  setup(ctx) {
    if (!process.env.TOTEX_MCP_URL || ctx.location?.workspaceID) return;
    const controller = new AbortController();
    let active;
    let lastPhase;
    let work = Promise.resolve();
    const binding = bind(async (root) => {
      // Attach or reconnect can land on a question that was asked before this TUI subscribed.
      lastPhase = undefined;
      const { session } = ctx.data;
      await Promise.allSettled([session.permission.sync(root), session.form.sync(root)]);
      if (root !== active || controller.signal.aborted) return;
      if (session.status(root) === "running")
        observe({
          type: "session.status",
          properties: { sessionID: root, status: { type: "busy" } },
        });
      for (const [kind, pending] of [
        ["permission", session.permission],
        ["question", session.form],
      ]) {
        for (const { id } of pending.list(root) ?? [])
          observe({ type: `${kind}.asked`, properties: { sessionID: root, id } });
      }
    });
    function observe(status) {
      if (status.properties.sessionID !== active) return;
      const receipt = binding.acknowledged();
      work = work
        .then(async () => {
          if (
            !(await receipt) ||
            status.properties.sessionID !== active ||
            controller.signal.aborted
          )
            return;
          const phase = status.properties.status?.type;
          if (phase && phase === lastPhase) return;
          lastPhase = phase;
          await report(status, controller.signal);
        })
        .catch(() => {});
    }
    const stopWatching = createRoot((dispose) => {
      createEffect(() => {
        const route = ctx.ui.router.current();
        const session = route.type === "session" && ctx.data.session.get(route.sessionID);
        const root =
          session && !session.location?.workspaceID ? ctx.data.session.root(session.id) : null;
        if (root !== active) lastPhase = undefined;
        active = root;
        binding.select(root, root ? ctx.data.session.family(root) : []);
      });
      return dispose;
    });
    const unsubscribe = eventTypes.map((type) =>
      ctx.data.on(type, (event) => observe(statusEvent(event))),
    );
    return () => {
      for (const stop of unsubscribe) stop();
      stopWatching();
      controller.abort();
      binding.close();
    };
  },
};
