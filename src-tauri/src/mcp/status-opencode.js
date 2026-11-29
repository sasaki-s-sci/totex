// OpenCode 1.x plugin API: https://opencode.ai/v1/docs/plugins/
// shortcut: 1.x events only; add a separate adapter when supporting OpenCode 2.x.
export const TotexStatus = async ({ client, $ }) => {
  if (!process.env.TOTEX_MCP_URL) return {};
  const command = __TOTEX_COMMAND__;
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
              status,
              error: error && { name: error.name },
            },
          });
          await $`${{ raw: command }} < ${Buffer.from(body)}`.quiet();
        })
        .catch(() => {});
      return pending;
    },
  };
};
