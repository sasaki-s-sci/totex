import CheckIcon from "@mui/icons-material/Check";
import ContentCopyIcon from "@mui/icons-material/ContentCopy";
import OpenInNewIcon from "@mui/icons-material/OpenInNew";
import { Alert, Box, Button, Checkbox, IconButton, Stack, Typography } from "@mui/material";
import { openUrl } from "@tauri-apps/plugin-opener";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { updateSettings, useAppSettings } from "../lib/appSettings";
import { copyText } from "../lib/clipboard";
import { type McpSetup, prepareMcp } from "../lib/mcp";
import { Row, ROW_HEIGHT, TICK_SX } from "./Row";

export function McpRows({ cwd }: { cwd?: string }) {
  const { t } = useTranslation();
  const { mcpServing } = useAppSettings();
  return (
    <>
      <Row label="MCP">
        <Checkbox
          size="small"
          sx={TICK_SX}
          checked={mcpServing}
          onChange={(event) => updateSettings({ mcpServing: event.target.checked })}
          slotProps={{ input: { "aria-label": t("canvas.mcp") } }}
        />
      </Row>
      {mcpServing && <SetupCommand key={cwd ?? ""} cwd={cwd} />}
    </>
  );
}

function SetupCommand({ cwd }: { cwd?: string }) {
  const { t } = useTranslation();
  const [setup, setSetup] = useState<McpSetup | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [retry, setRetry] = useState(0);
  // biome-ignore lint/correctness/useExhaustiveDependencies: Retry starts a fresh preparation.
  useEffect(() => {
    let alive = true;
    setSetup(null);
    setFailure(null);
    const read = async () => {
      try {
        const next = await prepareMcp(cwd);
        if (!alive) return;
        if (next) setSetup(next);
        else setFailure(t("canvas.mcpUnavailable"));
      } catch (error) {
        if (alive) setFailure(String(error));
      }
    };
    void read();
    return () => {
      alive = false;
    };
  }, [cwd, retry, t]);

  if (failure !== null)
    return (
      <Alert
        severity="error"
        action={
          <Button color="inherit" onClick={() => setRetry((value) => value + 1)}>
            {t("canvas.mcpRetry")}
          </Button>
        }
      >
        {t("canvas.mcpFailed")} {failure}
      </Alert>
    );
  if (!setup)
    return (
      <Typography variant="body2" color="text.secondary" role="status">
        {t("canvas.mcpPreparing")}
      </Typography>
    );
  return (
    <Box sx={{ pl: 1.5, minWidth: 0 }}>
      {(
        [
          ["codex", "Codex"],
          ["claude", "Claude Code"],
          ["opencode", "OpenCode"],
        ] as const
      ).map(([agent, name]) => (
        <AgentCommand
          key={`${agent}:${setup.commands[agent]}`}
          name={name}
          command={setup.commands[agent]}
          url={setup.pluginUrl && `${setup.pluginUrl}#${name.toLowerCase().replaceAll(" ", "-")}`}
        />
      ))}
    </Box>
  );
}

function AgentCommand({ name, command, url }: { name: string; command: string; url?: string }) {
  const { t } = useTranslation();
  const [linkFailed, setLinkFailed] = useState(false);
  // Older native releases return one complete shell statement per line.
  const shown = command.replace(/\r?\n/g, "; ");
  const repoLabel = t("canvas.mcpRepository", { agent: name });
  return (
    <Stack
      direction="row"
      role="group"
      aria-label={name}
      sx={{ minWidth: 0, minHeight: ROW_HEIGHT, alignItems: "center", gap: 0.5 }}
    >
      <Typography component="span" variant="body2" sx={{ minWidth: "6em", flexShrink: 0 }}>
        {name}
      </Typography>
      <CommandCopy name={name} command={shown} />
      {url && (
        <IconButton
          component="a"
          href={url}
          size="small"
          aria-label={repoLabel}
          title={linkFailed ? t("canvas.browserFailed") : repoLabel}
          color={linkFailed ? "error" : "default"}
          sx={{ flexShrink: 0, width: 26, height: 26 }}
          onClick={(event) => {
            event.preventDefault();
            setLinkFailed(false);
            void openUrl(url).catch(() => setLinkFailed(true));
          }}
        >
          <OpenInNewIcon sx={{ fontSize: 16 }} />
        </IconButton>
      )}
      {linkFailed && (
        <Box role="alert" sx={readerOnly}>
          {t("canvas.browserFailed")}
        </Box>
      )}
    </Stack>
  );
}

const readerOnly = {
  position: "absolute",
  width: "1px",
  height: "1px",
  clipPath: "inset(50%)",
  overflow: "hidden",
} as const;

function CommandCopy({ name, command }: { name: string; command: string }) {
  const { t } = useTranslation();
  const [copied, setCopied] = useState<"idle" | "copied" | "failed">("idle");
  const copyLabel = t("canvas.mcpCopyNamed", { agent: name });
  const feedback =
    copied === "failed"
      ? t("canvas.mcpCopyFailed")
      : copied === "copied"
        ? t("canvas.mcpCopied")
        : "";
  return (
    <>
      <Typography
        component="code"
        variant="body2"
        tabIndex={0}
        aria-label={t("canvas.mcpCommand", { agent: name })}
        sx={{
          flex: 1,
          minWidth: 0,
          py: 0.25,
          fontFamily: "var(--totex-mono, monospace)",
          whiteSpace: "pre",
          overflowX: "auto",
          overflowY: "hidden",
          userSelect: "text",
        }}
      >
        {command}
      </Typography>
      <IconButton
        size="small"
        aria-label={copyLabel}
        title={feedback || copyLabel}
        color={copied === "failed" ? "error" : "default"}
        sx={{ width: 26, height: 26, flexShrink: 0, "& svg": { fontSize: 16 } }}
        onClick={() => {
          void copyText(command).then(
            () => setCopied("copied"),
            () => setCopied("failed"),
          );
        }}
      >
        {copied === "copied" ? <CheckIcon /> : <ContentCopyIcon />}
      </IconButton>
      <Box component="span" role="status" sx={readerOnly}>
        {feedback}
      </Box>
    </>
  );
}
