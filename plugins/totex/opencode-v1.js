// OpenCode 1.x plugin API: https://opencode.ai/v1/docs/plugins/
import childProcess from "node:child_process";

export const TotexStatus = async ({ client }) => {
  if (!process.env.TOTEX_MCP_URL) return {};
  const { executable, wsl } = __TOTEX_RELAY__;
  const environment = {};
  if (wsl) {
    // Forward the current terminal address to the Windows process without storing it in argv.
    const shared = (process.env.WSLENV ?? "")
      .split(":")
      .filter((entry) => entry && entry.split("/")[0] !== "TOTEX_MCP_URL");
    environment.WSLENV = [...shared, "TOTEX_MCP_URL/w"].join(":");
  }
  let active;
  let pending = Promise.resolve();
  const types = new Set([
    "session.status",
    "session.idle",
    "session.error",
    "permission.asked",
    "permission.replied",
    "question.asked",
    "question.replied",
    "question.rejected",
  ]);
  return {
    config: async (config) => {
      config.mcp ??= {};
      if (!Object.hasOwn(config.mcp, "totex")) {
        config.mcp.totex = { type: "local", command: [executable, "--mcp-stdio"], environment };
      }
    },
    "chat.message": async ({ sessionID }) => {
      const session = await client.session.get({ path: { id: sessionID } }).catch(() => null);
      if (session?.data && !session.data.parentID) active = sessionID;
    },
    event: ({ event }) => {
      if (!types.has(event.type) || !event.properties?.sessionID) return;
      // Serialize lookups and sends so a slow busy event cannot overwrite idle.
      pending = pending
        .then(async () => {
          const id = event.properties.sessionID;
          if (!active) {
            const session = await client.session.get({ path: { id } });
            if (!session.data || session.data.parentID) return;
            active = id;
          }
          if (id !== active) return;
          const { sessionID, id: request, requestID, status, error } = event.properties;
          const body = JSON.stringify({
            type: event.type,
            properties: {
              sessionID,
              id: request,
              requestID,
              status: status && { type: status.type },
              error: error && { name: error.name },
            },
          });
          await new Promise((resolve) => {
            const child = childProcess.execFile(
              executable,
              ["--agent-hook", "opencode"],
              {
                env: { ...process.env, ...environment },
                windowsHide: true,
              },
              () => resolve(),
            );
            // The relay may exit before it reads stdin, including when the terminal has closed.
            child.stdin.on("error", () => {});
            child.stdin.end(body);
          });
        })
        .catch(() => {});
      return pending;
    },
  };
};
