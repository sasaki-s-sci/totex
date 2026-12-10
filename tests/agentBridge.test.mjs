import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const bridge = fileURLToPath(new URL("../plugins/totex/bridge.mjs", import.meta.url));
const address = "http://127.0.0.1:26374/s/0123456789abcdef";

function fixture(t) {
  const home = mkdtempSync(join(tmpdir(), "totex-agent-bridge-"));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  mkdirSync(join(home, ".totex"));
  const call = (mode, agent, env = {}) =>
    spawnSync(process.execPath, [bridge, mode, agent], {
      encoding: "utf8",
      env: { ...process.env, HOME: home, USERPROFILE: home, TOTEX_MCP_URL: "", ...env },
      input: "lifecycle or MCP message\n",
    });
  return { home, call };
}

test("observers outside totex exit quietly; an unavailable MCP connection reports setup", (t) => {
  const { call } = fixture(t);
  for (const [mode, agent] of [
    ["hook", "claude"],
    ["bind", "opencode"],
    ["hook", "opencode"],
  ]) {
    const observer = call(mode, agent);
    assert.equal(observer.status, 0);
    assert.equal(observer.stdout + observer.stderr, "");
  }
  const mcp = call("mcp", "claude");
  assert.equal(mcp.status, 1);
  assert.match(mcp.stderr, /terminal with MCP enabled/);
  const missing = call("mcp", "codex", { TOTEX_MCP_URL: address });
  assert.equal(missing.status, 1);
  assert.match(missing.stderr, /Settings/);
  assert.ok(!missing.stderr.includes(address));
});

test("shared MCP excludes the launch terminal address, while its TUI and terminal routes retain it", {
  skip: process.platform === "win32",
}, (t) => {
  const { home, call } = fixture(t);
  const exe = join(home, "user's $app.exe");
  writeFileSync(
    exe,
    [
      "#!/usr/bin/env node",
      "const {readFileSync} = require('node:fs');",
      "console.log(JSON.stringify({ args: process.argv.slice(2), input: readFileSync(0, 'utf8'), shared: process.env.WSLENV, scoped: process.env.TOTEX_MCP_URL, token: process.env.TOTEX_MCP_TOKEN }));",
    ].join("\n"),
    { mode: 0o700 },
  );
  writeFileSync(join(home, ".totex", "agent-executable"), exe);
  for (const [mode, agent, args, scoped] of [
    ["mcp", "codex", ["--mcp-stdio", "--codex"], false],
    ["hook", "codex", ["--agent-hook", "codex"], false],
    ["mcp", "opencode", ["--mcp-stdio", "--opencode"], false],
    ["mcp", "claude", ["--mcp-stdio"], true],
    ["bind", "opencode", ["--opencode-bind"], true],
    ["hook", "opencode", ["--agent-hook", "opencode", "--bound"], true],
  ]) {
    const result = call(mode, agent, {
      TOTEX_MCP_URL: address,
      TOTEX_MCP_TOKEN: "fixture-terminal",
      WSLENV: "KEEP/w:TOTEX_MCP_URL/p:TOTEX_MCP_TOKEN/w",
    });
    assert.equal(result.status, 0, result.stderr);
    const child = JSON.parse(result.stdout);
    assert.deepEqual(child.args, args);
    assert.equal(child.input, "lifecycle or MCP message\n");
    assert.equal(child.scoped, scoped ? address : undefined);
    assert.equal(child.token, undefined);
    if (process.platform === "linux")
      assert.equal(child.shared, scoped ? "KEEP/w:TOTEX_MCP_URL/w" : "KEEP/w");
  }
  const daemon = call("mcp", "opencode");
  assert.equal(daemon.status, 0, daemon.stderr);
  assert.deepEqual(JSON.parse(daemon.stdout).args, ["--mcp-stdio", "--opencode"]);
});
