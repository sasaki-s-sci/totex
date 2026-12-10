import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, join } from "node:path";

const [mode, agent] = process.argv.slice(2);
const observing = mode === "hook" || mode === "bind";

function run() {
  let args;
  switch (mode) {
    case "bind":
      if (agent !== "opencode") return failed();
      args = ["--opencode-bind"];
      break;
    case "hook":
      args = ["--agent-hook", agent];
      if (agent === "opencode") args.push("--bound");
      break;
    case "mcp":
      args = agent === "claude" ? ["--mcp-stdio"] : ["--mcp-stdio", `--${agent}`];
      break;
    default:
      return failed("Expected mcp, hook or bind and a supported agent name.");
  }
  if (!["codex", "claude", "opencode"].includes(agent)) return failed();
  const scoped = agent === "claude" || (agent === "opencode" && observing);
  if (scoped && !process.env.TOTEX_MCP_URL) {
    if (observing) return;
    return failed("Start the agent in a new totex terminal with MCP enabled.");
  }
  const executable = readFileSync(join(homedir(), ".totex", "agent-executable"), "utf8");
  if (!isAbsolute(executable) || /[\0\r\n]/.test(executable)) return failed();
  const env = { ...process.env };
  // The relay authenticates with the scoped URL or its own stored credential.
  delete env.TOTEX_MCP_TOKEN;
  if (!scoped) delete env.TOTEX_MCP_URL;
  if (process.platform === "linux" && /\.exe$/i.test(executable)) {
    // Only a per-terminal client can forward its address into Windows.
    const shared = (env.WSLENV ?? "")
      .split(":")
      .filter((v) => v && !["TOTEX_MCP_TOKEN", "TOTEX_MCP_URL"].includes(v.split("/")[0]));
    if (scoped) shared.push("TOTEX_MCP_URL/w");
    env.WSLENV = shared.join(":");
  }
  const child = spawn(executable, args, { env, stdio: "inherit", windowsHide: true });
  const stop = () => child.kill();
  process.once("SIGTERM", stop);
  process.once("SIGINT", stop);
  child.once("error", () => failed());
  child.once("close", (code) => {
    process.removeListener("SIGTERM", stop);
    process.removeListener("SIGINT", stop);
    if (!observing && process.exitCode !== 1) process.exitCode = code ?? 1;
  });
}

function failed(
  message = "Open Settings → MCP in totex for this terminal environment, then reconnect.",
) {
  if (observing) return;
  console.error(message);
  process.exitCode = 1;
}

try {
  run();
} catch {
  failed();
}
