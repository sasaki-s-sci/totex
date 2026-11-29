import { invoke } from "@tauri-apps/api/core";
import type { AgentStatus } from "../monitor/model";

export type TerminalReport = {
  title?: string;
  status?: AgentStatus;
  cli?: {
    agent: "codex" | "claude" | "opencode";
    sessionId: string;
    status: "loading" | "running" | "permission" | "idle" | "stopped" | "failure" | "exited";
  } | null;
};

export type McpSetup = {
  commands: Record<"codex" | "claude" | "opencode", string>;
  environment: string;
};

export function prepareMcp(cwd?: string): Promise<McpSetup | null> {
  return invoke<McpSetup | null>("mcp_setup", { cwd });
}

export function servingNow(): Promise<number | null> {
  return invoke<number | null>("mcp_serving");
}

export function serve(): Promise<number> {
  return invoke<number>("mcp_serve");
}

export function stopServing(): Promise<void> {
  return invoke<void>("mcp_stop");
}
