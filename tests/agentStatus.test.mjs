import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";

test("OpenCode status follows the selected root session and keeps event order", async () => {
  const source = (
    await readFile(new URL("../src-tauri/src/mcp/status-opencode.js", import.meta.url), "utf8")
  )
    .replace("__TOTEX_COMMAND__", JSON.stringify("totex --agent-hook opencode"))
    .replace("process.env.TOTEX_MCP_URL", JSON.stringify("http://127.0.0.1:26374/s/fixture"));
  const { TotexStatus } = await import(`data:text/javascript,${encodeURIComponent(source)}`);
  const sent = [];
  const plugin = await TotexStatus({
    client: {
      session: {
        get: async ({ path }) => ({
          data: { id: path.id, parentID: path.id === "child" ? "parent" : undefined },
        }),
      },
    },
    $: (_strings, command, body) => {
      assert.equal(command.raw, "totex --agent-hook opencode");
      return { quiet: async () => sent.push(JSON.parse(body.toString())) };
    },
  });
  const event = (sessionID, type) =>
    plugin.event({
      event: { type: "session.status", properties: { sessionID, status: { type } } },
    });
  await event("child", "busy");
  assert.equal(sent.length, 0);
  await plugin["chat.message"]({ sessionID: "parent" });
  await plugin["chat.message"]({ sessionID: "child" });
  await Promise.all([
    event("parent", "busy"),
    event("parent", "idle"),
    event("child", "busy"),
    event("other", "busy"),
  ]);
  assert.deepEqual(
    sent.map(({ properties }) => [properties.sessionID, properties.status.type]),
    [
      ["parent", "busy"],
      ["parent", "idle"],
    ],
  );
  await plugin["chat.message"]({ sessionID: "other" });
  await event("other", "retry");
  assert.equal(sent.at(-1).properties.sessionID, "other");
});
