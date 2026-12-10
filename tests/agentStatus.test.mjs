import assert from "node:assert/strict";
import childProcess from "node:child_process";
import { readFile } from "node:fs/promises";
import { PassThrough } from "node:stream";
import { test } from "node:test";

const template = await readFile(
  new URL("../plugins/totex/opencode-v1.js", import.meta.url),
  "utf8",
);
const address = "http://127.0.0.1:26374/s/0123456789abcdef";
const executable = "/mnt/c/Program Files/O'Brien & co/totex.exe";
async function openCode(env, wsl = false) {
  const source = template
    .replace("__TOTEX_RELAY__", JSON.stringify({ executable, wsl }))
    .replaceAll("process.env", `(${JSON.stringify(env)})`);
  const { TotexStatus } = await import(`data:text/javascript,${encodeURIComponent(source)}`);
  return TotexStatus({
    client: {
      session: {
        get: async ({ path }) => ({
          data: { id: path.id, parentID: path.id === "child" ? "parent" : undefined },
        }),
      },
    },
  });
}

test("OpenCode v1 adds one terminal-scoped local MCP and respects other definitions", async () => {
  assert.deepEqual(await openCode({}), {});
  for (const wsl of [false, true]) {
    const plugin = await openCode(
      { TOTEX_MCP_URL: address, WSLENV: "OTHER/p:TOTEX_MCP_URL/u" },
      wsl,
    );
    const config = {};
    await plugin.config(config);
    const local = config.mcp.totex;
    assert.deepEqual(local, {
      type: "local",
      command: [executable, "--mcp-stdio"],
      environment: wsl ? { WSLENV: "OTHER/p:TOTEX_MCP_URL/w" } : {},
    });
    assert.equal(JSON.stringify(config).includes(address), false);
    await plugin.config(config);
    assert.equal(config.mcp.totex, local);
    for (const totex of [{ enabled: false }, { type: "remote", url: "https://example.test/mcp" }]) {
      const user = { mcp: { totex, other: local } };
      await plugin.config(user);
      assert.equal(user.mcp.totex, totex);
      assert.equal(user.mcp.other, local);
    }
  }
});

test("OpenCode status follows the selected root session and keeps event order", async (t) => {
  const sent = [];
  const calls = [];
  t.mock.method(childProcess, "execFile", (program, args, options, done) => {
    calls.push({ program, args, env: options.env });
    const stdin = new PassThrough();
    stdin.on("data", (chunk) => sent.push(JSON.parse(chunk.toString())));
    stdin.on("end", done);
    return { stdin };
  });
  const plugin = await openCode({ TOTEX_MCP_URL: address, WSLENV: "OTHER/p" }, true);
  const event = (sessionID, type) =>
    plugin.event({
      event: {
        type: "session.status",
        properties: { sessionID, status: { type, message: "private" } },
      },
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
  assert.ok(calls.every(({ program }) => program === executable));
  for (const { args, env } of calls) {
    assert.deepEqual(args, ["--agent-hook", "opencode"]);
    assert.equal(env.TOTEX_MCP_URL, address);
    assert.equal(env.WSLENV, "OTHER/p:TOTEX_MCP_URL/w");
  }
  assert.equal(JSON.stringify(sent).includes("private"), false);
});
