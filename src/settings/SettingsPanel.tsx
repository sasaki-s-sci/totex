import { Box, Paper, Typography } from "@mui/material";
import { useTranslation } from "react-i18next";
import { CloseMark, MarkButton } from "../marks";
import { settingsPart } from "../parts";
import { HEADER_HEIGHT, HEADER_INSET } from "../window/WindowControls";

export function SettingsPanel({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  const Settings = settingsPart.use();
  const closeSettings = () => {
    onClose();
    document.querySelector<HTMLElement>('[aria-controls="settings-panel"]')?.focus();
  };
  return (
    <Paper
      component="aside"
      id="settings-panel"
      aria-labelledby="settings-panel-title"
      elevation={4}
      onKeyDown={(event) => {
        if (
          event.key === "Escape" &&
          !event.defaultPrevented &&
          event.currentTarget.contains(event.target as Node)
        ) {
          event.stopPropagation();
          closeSettings();
        }
      }}
      sx={{
        position: "absolute",
        zIndex: 1200,
        top: HEADER_HEIGHT + 6,
        left: HEADER_INSET,
        width: "min(27rem, calc(100% - 32px))",
        maxHeight: `calc(100% - ${HEADER_HEIGHT + 20}px)`,
        display: "flex",
        flexDirection: "column",
      }}
    >
      <Box
        sx={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          px: 2,
          py: 1,
        }}
      >
        <Typography
          id="settings-panel-title"
          component="h2"
          variant="subtitle1"
          sx={{ fontWeight: 600, fontStretch: "94%", letterSpacing: "-0.015em" }}
        >
          {t("settings.title")}
        </Typography>
        <MarkButton label={t("folder.close")} onClick={closeSettings}>
          <CloseMark />
        </MarkButton>
      </Box>
      <Box sx={{ overflow: "auto", overscrollBehavior: "contain" }}>{Settings && <Settings />}</Box>
    </Paper>
  );
}
