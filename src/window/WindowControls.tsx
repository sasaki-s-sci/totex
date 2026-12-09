import { Box, Stack } from "@mui/material";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { useMemo } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import { CloseMark, MARK_BUTTON, MarkButton, MaximiseMark, MinimiseMark } from "../marks";
import { usePageHeaderHost } from "../page/PageWorkspace";
import { useWindowFill } from "./useWindowFill";
import "./header.css";

// The drag region is a sheet behind the marks: a press inside `data-tauri-drag-region` is a press
// on the window, so a button under one cannot be clicked.
/** Clear of the resize frame an undecorated window keeps at its edges. */
export const HEADER_INSET = 8;

export const HEADER_PAD_Y = 2;
export const HEADER_HEIGHT = MARK_BUTTON + 2 * HEADER_PAD_Y;

const MARK_GAP = 2;

/** Read by the right sidebar, whose band ends where these marks begin. */
export const HEADER_MARKS = MARK_BUTTON * 3 + MARK_GAP * 2 + HEADER_INSET;

export function WindowControls() {
  const { t } = useTranslation();
  const header = usePageHeaderHost();
  const appWindow = useMemo(() => getCurrentWindow(), []);
  // Maximise cannot be taken at the system's word; see the hook.
  const { filling, toggle } = useWindowFill();

  const controls = (
    <Box
      className="window-controls"
      sx={
        header
          ? { display: "flex" }
          : { position: "absolute", top: HEADER_PAD_Y, right: HEADER_INSET, zIndex: 1200 }
      }
    >
      <Box
        data-tauri-drag-region
        sx={{ position: "absolute", inset: -4, borderRadius: 1, zIndex: 0 }}
      />
      <Stack
        direction="row"
        spacing={`${MARK_GAP}px`}
        sx={{
          position: "relative",
          zIndex: 1,
          alignItems: "center",
          // See-through in the gaps, so the sheet behind gets those presses.
          pointerEvents: "none",
          "& > *": { pointerEvents: "auto" },
        }}
      >
        <MarkButton
          label={t("window.minimise")}
          onClick={() => void appWindow.minimize().catch(() => undefined)}
        >
          <MinimiseMark />
        </MarkButton>
        <MarkButton
          label={filling ? t("window.restore") : t("window.maximise")}
          onClick={() => void toggle()}
        >
          <MaximiseMark on={filling} />
        </MarkButton>
        <MarkButton
          label={t("window.close")}
          danger
          onClick={() => void appWindow.close().catch(() => undefined)}
        >
          <CloseMark />
        </MarkButton>
      </Stack>
    </Box>
  );
  return header ? createPortal(controls, header) : controls;
}
