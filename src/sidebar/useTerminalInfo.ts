import { invoke } from "@tauri-apps/api/core";
import { useEffect, useState } from "react";
import type { TerminalReport } from "../lib/mcp";
import type { Glance } from "../monitor/model";

export function useTerminalInfo(open: boolean) {
  const [reports, setReports] = useState<Record<string, TerminalReport | null>>({});
  const [glances, setGlances] = useState<Record<string, Glance>>({});
  useEffect(() => {
    if (!open) return;
    let live = true;
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      const [reported, standing] = await Promise.allSettled([
        invoke<{ id: string; report: TerminalReport | null }[]>("mcp_reports"),
        invoke<Glance[]>("pty_standing"),
      ]);
      if (!live) return;
      if (reported.status === "fulfilled")
        setReports(Object.fromEntries(reported.value.map(({ id, report }) => [id, report])));
      else
        setReports((before) =>
          Object.fromEntries(
            Object.entries(before).map(([id, report]) => [id, report && { ...report, cli: null }]),
          ),
        );
      // Do not keep a stale running state if the CLI can no longer be read.
      setGlances(
        standing.status === "fulfilled"
          ? Object.fromEntries(standing.value.map((glance) => [glance.id, glance]))
          : {},
      );
      timer = setTimeout(poll, 1000);
    };
    void poll();
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [open]);
  return { reports, glances };
}
