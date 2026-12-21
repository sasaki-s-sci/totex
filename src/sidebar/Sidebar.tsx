import { Box, type BoxProps } from "@mui/material";
import { createContext, type ReactNode, useRef } from "react";
import { useTranslation } from "react-i18next";
import { HEADER_HEIGHT } from "../window/WindowControls";
import { ResizeGrip, useResizeGrip } from "./useResizeGrip";

const SIZING = {
  left: { min: 200, initial: 288, storageKey: "totex.sidebarWidth" },
  right: { min: 260, initial: 420, storageKey: "totex.panel.width" },
};
const MIN_WIDTH = SIZING.left.min + SIZING.right.min;

export const SidebarOpen = createContext(true);

type Props = Omit<BoxProps, "children"> & {
  side: "left" | "right";
  open: boolean;
  band: ReactNode;
  children: ReactNode;
};

/** Put away with `display: none` rather than unmounted, so what is inside keeps its state. */
export function Sidebar({ side, open, band, children, sx, ...box }: Props) {
  const { t } = useTranslation();
  const element = useRef<HTMLDivElement>(null);
  const sizing = SIZING[side];
  const { width, grip } = useResizeGrip({
    ...sizing,
    open,
    side: side === "left" ? "end" : "start",
    element,
  });

  return (
    <Box
      ref={element}
      {...box}
      style={{ ...box.style, width }}
      sx={{
        position: "relative",
        boxSizing: "border-box",
        flex: "0 1 auto",
        "--sidebar-min-width": `${sizing.min}px`,
        // Share any transient viewport narrower than the native window minimum.
        minWidth: `min(${sizing.min}px, 100% * ${sizing.min} / ${MIN_WIDTH})`,
        // Round the proportional ceiling outwards so touching edges stay flush at fractional widths.
        maxWidth: "min(100%, calc(var(--sidebar-share, 100%) + 1px))",
        "@supports (width: round(up, 1%, 1px))": {
          maxWidth: "min(100%, round(up, var(--sidebar-share, 100%), 1px))",
        },
        overflow: "clip",
        display: open ? "flex" : "none",
        flexDirection: "column",
        "--mui-palette-background-paper": "var(--mui-palette-background-default)",
        ...sx,
      }}
    >
      <ResizeGrip label={t("resize.width")} {...grip} />
      {band != null && (
        <Box
          className="sidebar-band"
          sx={{ position: "relative", flex: "none", height: HEADER_HEIGHT }}
        >
          {/* A press inside a drag region is a press on the window, so the sheet sits behind the
            marks, not around them. */}
          <Box
            data-tauri-drag-region
            sx={{
              position: "absolute",
              inset: 0,
              cursor: "grab",
            }}
          />
          {band}
        </Box>
      )}
      <SidebarOpen.Provider value={open}>{children}</SidebarOpen.Provider>
    </Box>
  );
}
