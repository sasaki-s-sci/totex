// biome-ignore-all lint/suspicious/noTemplateCurlyInString: The hosts expand these placeholders after installation.
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const repo = fileURLToPath(new URL("../", import.meta.url));
const json = (path) => JSON.parse(readFileSync(path, "utf8"));
const catalog = json(join(repo, ".claude-plugin/marketplace.json"));
const entry = catalog.plugins.find((plugin) => plugin.name === "totex");
const root = resolve(repo, entry.source);
const codex = json(join(root, ".codex-plugin/plugin.json"));
const claude = json(join(root, ".claude-plugin/plugin.json"));

test("both hosts discover the same plugin and start their own stdio connection", () => {
  assert.equal(catalog.name, "totex");
  assert.equal(codex.name, entry.name);
  assert.equal(claude.name, entry.name);
  assert.equal(codex.version, claude.version);
  assert.equal(codex.hooks, undefined);
  assert.equal(claude.hooks, undefined);
  assert.ok(!existsSync(join(root, "hooks/hooks.json")));
  assert.ok(existsSync(join(root, "bridge.mjs")));
  const address = "${TOTEX_MCP_URL:-}";
  const codexServer = codex.mcpServers.totex;
  assert.equal(codexServer.command, "node");
  assert.equal(codexServer.cwd, ".");
  assert.deepEqual(codexServer.args, ["bridge.mjs", "mcp", "codex"]);
  assert.equal(claude.mcpServers.totex.command, "node");
  assert.deepEqual(claude.mcpServers.totex.args, [
    "${CLAUDE_PLUGIN_ROOT}/bridge.mjs",
    "mcp",
    "claude",
  ]);
  assert.equal(claude.mcpServers.totex.env.TOTEX_MCP_URL, address);
});
