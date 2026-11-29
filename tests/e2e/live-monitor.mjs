import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { launch, stop, waitFor } from "./runtime.mjs";

// Explicitly opt in: this test uses existing authentication and can consume provider credits.
const agent = process.env.TOTEX_TEST_MONITOR_AGENT ?? "custom";
assert.ok(["claude", "codex", "opencode", "custom"].includes(agent), `Unknown agent ${agent}`);
const command = process.env.TOTEX_TEST_ACP_COMMAND ?? "";
if (agent === "custom" && !command)
  throw new Error("Set TOTEX_TEST_MONITOR_AGENT, or TOTEX_TEST_ACP_COMMAND for a custom ACP agent");
const args = JSON.parse(process.env.TOTEX_TEST_ACP_ARGS ?? "[]");
const model = process.env.TOTEX_TEST_MONITOR_MODEL ?? "";
assert.ok(Array.isArray(args) && args.every((arg) => typeof arg === "string"));
const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const output = join(
  root,
  "test-results",
  "live-monitor",
  new Date().toISOString().replaceAll(":", "-"),
);
mkdirSync(output, { recursive: true });
const observation = join(output, "observation.json");
const result = { status: "failed", started: new Date().toISOString(), agent, command, args, model };
let test;
try {
  test = launch(
    "cargo",
    [
      "test",
      "--locked",
      "--manifest-path",
      join(root, "src-tauri/Cargo.toml"),
      "-p",
      "totex-services",
      "--test",
      "live_monitor",
      "--",
      "--ignored",
      "--nocapture",
    ],
    join(output, "service.log"),
    { ...process.env, SHELL: "/bin/sh", TOTEX_TEST_MONITOR_OUTPUT: observation },
  );
  await waitFor(
    () => test.failure || test.exitCode !== null || test.signalCode !== null,
    "live monitor test",
    600000,
  );
  if (test.failure) throw test.failure;
  assert.equal(test.exitCode, 0, "Live observation failed; see service.log");
  Object.assign(result, JSON.parse(readFileSync(observation, "utf8")), { status: "passed" });
} catch (error) {
  result.error = error.stack ?? String(error);
  process.exitCode = 1;
} finally {
  await stop(test);
  writeFileSync(join(output, "result.json"), `${JSON.stringify(result, null, 2)}\n`);
  console.log(`Live Monitor ${result.status}: ${join(output, "result.json")}`);
  if (result.error) console.error(result.error);
}
