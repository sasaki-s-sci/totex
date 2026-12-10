import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

import { createEffect, createRoot } from "solid-js";

const bridge = fileURLToPath(new URL("./bridge.mjs", import.meta.url));

// One pipe per TUI. The native relay releases this terminal's binding when the pipe closes.
function bind() {
  let child;
  let retry;
  let stopped = false;
  let current = null;
  function send() {
    if (!child) {
      if (!current || stopped) return;
      clearTimeout(retry);
      child = spawn("node", [bridge, "bind", "opencode"], {
        stdio: ["pipe", "ignore", "ignore"],
        windowsHide: true,
      });
      child.on("error", () => {});
      child.stdin.on("error", () => {});
      child.once("close", () => {
        child = undefined;
        if (current && !stopped) retry = setTimeout(send, 1000);
      });
    }
    child.stdin.write(`${current ?? '{"sessionID":null}'}\n`);
  }
  return {
    select(sessionID, family) {
      const next = sessionID
        ? JSON.stringify({ sessionID, sessionIDs: [...new Set([sessionID, ...family])].sort() })
        : null;
      if (next !== current) {
        current = next;
        send();
      }
    },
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
    const binding = bind();
    const stopWatching = createRoot((dispose) => {
      createEffect(() => {
        const route = ctx.ui.router.current();
        const session = route.type === "session" && ctx.data.session.get(route.sessionID);
        const root =
          session && !session.location?.workspaceID ? ctx.data.session.root(session.id) : null;
        binding.select(root, root ? ctx.data.session.family(root) : []);
      });
      return dispose;
    });
    return () => {
      stopWatching();
      binding.close();
    };
  },
};
