import CheckIcon from "@mui/icons-material/Check";
import ContentCopyIcon from "@mui/icons-material/ContentCopy";
import KeyboardArrowRightIcon from "@mui/icons-material/KeyboardArrowRight";
import OpenInNewIcon from "@mui/icons-material/OpenInNew";
import {
  Alert,
  Box,
  Button,
  ButtonBase,
  Checkbox,
  IconButton,
  Stack,
  Typography,
} from "@mui/material";
import { openUrl } from "@tauri-apps/plugin-opener";
import { useEffect, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { updateSettings, useAppSettings } from "../lib/appSettings";
import { copyText } from "../lib/clipboard";
import { type McpSetup, prepareMcp } from "../lib/mcp";
import { Picker } from "./Picker";
import { Row, TICK_SX } from "./Row";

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
          legacyCommand={agent === "opencode" ? setup.commands.opencodeV1 : undefined}
        />
      ))}
    </Box>
  );
}

function AgentCommand({
  name,
  command,
  url,
  legacyCommand,
}: {
  name: string;
  command: string;
  url?: string;
  legacyCommand?: string;
}) {
  const { t } = useTranslation();
  const contents = useId();
  const [open, setOpen] = useState(false);
  const [version, setVersion] = useState(2);
  const [linkFailed, setLinkFailed] = useState(false);
  // Older native releases return one complete shell statement per line.
  const shown = (version === 1 && legacyCommand ? legacyCommand : command).replace(/\r?\n/g, "; ");
  const repoLabel = t("canvas.mcpRepository", { agent: name });
  return (
    <Stack
      direction="row"
      role="group"
      aria-label={name}
      sx={{ minWidth: 0, minHeight: 30, alignItems: "center", gap: 0.5 }}
    >
      <ButtonBase
        type="button"
        aria-expanded={open}
        aria-controls={contents}
        onClick={() => setOpen(!open)}
        sx={{
          flexShrink: 0,
          gap: 0.25,
          minHeight: 26,
          typography: "body2",
          whiteSpace: "nowrap",
          "&:focus-visible": { outline: "1px solid var(--mui-palette-primary-main)" },
        }}
      >
        <KeyboardArrowRightIcon
          sx={{ fontSize: 14, transform: open ? "rotate(90deg)" : undefined }}
        />
        {name}
      </ButtonBase>
      <Box
        id={contents}
        hidden={!open}
        sx={{
          "&:not([hidden])": { display: "flex" },
          alignItems: "center",
          flex: 1,
          gap: 0.5,
          minWidth: 0,
        }}
      >
        {open && (
          <>
            {url && (
              <IconButton
                component="a"
                href={url}
                size="small"
                aria-label={repoLabel}
                title={linkFailed ? t("canvas.browserFailed") : repoLabel}
                color={linkFailed ? "error" : "default"}
                sx={{ flexShrink: 0, width: 22, height: 24 }}
                onClick={(event) => {
                  event.preventDefault();
                  setLinkFailed(false);
                  void openUrl(url).catch(() => setLinkFailed(true));
                }}
              >
                <OpenInNewIcon sx={{ fontSize: 13 }} />
              </IconButton>
            )}
            {legacyCommand && (
              <Box sx={{ flexShrink: 0 }}>
                <Picker
                  label={t("canvas.mcpOpenCodeVersion")}
                  width={52}
                  value={version}
                  options={[
                    { value: 2, label: "2.x" },
                    { value: 1, label: "1.x" },
                  ]}
                  onChange={setVersion}
                />
              </Box>
            )}
            <CommandCopy key={shown} name={name} command={shown} />
            {linkFailed && (
              <Box role="alert" sx={readerOnly}>
                {t("canvas.browserFailed")}
              </Box>
            )}
          </>
        )}
      </Box>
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
        component="pre"
        tabIndex={0}
        aria-label={t("canvas.mcpCommand", { agent: name })}
        sx={{
          flex: 1,
          minWidth: 0,
          m: 0,
          py: 0.25,
          fontFamily: "monospace",
          fontSize: 12,
          lineHeight: "18px",
          whiteSpace: "pre",
          overflowX: "auto",
          overflowY: "hidden",
          userSelect: "text",
        }}
      >
        <code>{command}</code>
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
