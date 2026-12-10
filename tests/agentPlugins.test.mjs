// biome-ignore-all lint/suspicious/noTemplateCurlyInString: The hosts expand these placeholders after installation.
import assert from "node:assert/strict";
import { execFileSync, execSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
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

test("each observed lifecycle event reaches its host's hook with an arbitrary install path", (t) => {
  const installed = mkdtempSync(join(tmpdir(), "totex plugins '$ test-"));
  t.after(() => rmSync(installed, { recursive: true, force: true }));
  writeFileSync(
    join(installed, "bridge.mjs"),
    "console.log(JSON.stringify(process.argv.slice(2)))",
  );
  const common = [
    "SessionStart",
    "UserPromptSubmit",
    "PreToolUse",
    "PermissionRequest",
    "PostToolUse",
    "PreCompact",
    "PostCompact",
    "Stop",
    "SessionEnd",
  ];
  const hosts = {
    codex: [codex.hooks, ["PreModelRequest", "PostModelRequest", "Interrupt"]],
    claude: [
      "hooks/hooks.json",
      ["PostToolUseFailure", "StopFailure", "Notification", "Elicitation", "ElicitationResult"],
    ],
  };
  for (const [host, [path, events]] of Object.entries(hosts)) {
    const { hooks } = json(join(root, path));
    assert.deepEqual(Object.keys(hooks).sort(), [...common, ...events].sort());
    const handler = hooks.Stop[0].hooks[0];
    for (const groups of Object.values(hooks)) {
      assert.deepEqual(groups, [{ hooks: [handler] }]);
    }
    const options = {
      cwd: tmpdir(),
      encoding: "utf8",
      env: { ...process.env, PLUGIN_ROOT: installed },
    };
    if (host === "codex") {
      const commands =
        process.platform === "win32"
          ? [handler.commandWindows]
          : [handler.command, handler.commandWindows];
      for (const command of commands) {
        assert.deepEqual(JSON.parse(execSync(command, options)), ["hook", host]);
      }
    } else {
      const args = handler.args.map((arg) => arg.replace("${CLAUDE_PLUGIN_ROOT}", installed));
      assert.deepEqual(JSON.parse(execFileSync(handler.command, args, options)), ["hook", host]);
    }
  }
});
