import { Box, Paper, Typography } from "@mui/material";
import { type PointerEvent, useRef } from "react";
import { useTranslation } from "react-i18next";
import { CloseMark, MarkButton } from "../marks";
import { settingsPart } from "../parts";
import { HEADER_HEIGHT, HEADER_INSET } from "../window/WindowControls";

export function SettingsPanel({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  const Settings = settingsPart.use();
  const panelRef = useRef<HTMLElement>(null);
  const grab = useRef<{ pointerId: number; x: number; y: number } | null>(null);

  const startDrag = (event: PointerEvent<HTMLDivElement>) => {
    const panel = panelRef.current;
    if (
      !panel ||
      grab.current !== null ||
      event.button !== 0 ||
      !event.isPrimary ||
      (event.target as Element).closest("button")
    )
      return;
    event.preventDefault();
    panel.focus({ preventScroll: true });
    grab.current = {
      pointerId: event.pointerId,
      x: event.clientX - panel.offsetLeft,
      y: event.clientY - panel.offsetTop,
    };
    event.currentTarget.setPointerCapture(event.pointerId);
  };

  const movePanel = (event: PointerEvent<HTMLDivElement>) => {
    const panel = panelRef.current;
    const point = grab.current;
    if (!panel || point?.pointerId !== event.pointerId) return;
    panel.style.setProperty("--settings-x", `${event.clientX - point.x}px`);
    panel.style.setProperty("--settings-y", `${event.clientY - point.y}px`);
  };

  const closeSettings = () => {
    onClose();
    document.querySelector<HTMLElement>('[aria-controls="settings-panel"]')?.focus();
  };
  return (
    <Paper
      ref={panelRef}
      component="aside"
      id="settings-panel"
      aria-labelledby="settings-panel-title"
      tabIndex={-1}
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
        "--settings-width": "min(27rem, calc(100% - 32px))",
        // Leave room for the header and a scrollable row when dragged to the bottom.
        "--settings-top": `clamp(0px, var(--settings-y, ${HEADER_HEIGHT + 6}px), calc(100% - 6rem))`,
        position: "absolute",
        zIndex: 1200,
        top: "var(--settings-top)",
        left: `clamp(0px, var(--settings-x, ${HEADER_INSET}px), calc(100% - var(--settings-width)))`,
        width: "var(--settings-width)",
        maxHeight: "calc(100% - var(--settings-top) - 14px)",
        border: "1px solid var(--mui-palette-divider)",
        display: "flex",
        flexDirection: "column",
      }}
    >
      <Box
        onPointerDown={startDrag}
        onPointerMove={movePanel}
        onLostPointerCapture={(event) => {
          if (event.target === event.currentTarget && grab.current?.pointerId === event.pointerId)
            grab.current = null;
        }}
        sx={{
          display: "flex",
          flexShrink: 0,
          alignItems: "center",
          justifyContent: "space-between",
          cursor: "grab",
          "&:active": { cursor: "grabbing" },
          touchAction: "none",
          userSelect: "none",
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
