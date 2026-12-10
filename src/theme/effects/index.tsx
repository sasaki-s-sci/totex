// Each effect owns its layer for as long as its declaration enables it.
import { useColorScheme } from "@mui/material/styles";
import useMediaQuery from "@mui/material/useMediaQuery";
import { useLayoutEffect, useState } from "react";

import { isCardWindow } from "../../lib/thisWindow";
import { hasWorkspaceBackdrop, useAppearance } from "../appearance";
import { blurSheet, GROUND_SHEET, opacitySheet, scanlineSheet } from "./css";
import glow from "./glow.css?inline";
import { LiquidGlass } from "./LiquidGlass";
import { useMaterial } from "./material";
import { useStyleSheet } from "./sheet";
import { Wave } from "./Wave";
import workspace from "./workspace.css?inline";

export function Effects() {
  // Torn windows paint their own card on a clear ground.
  const [main] = useState(() => !isCardWindow());
  const appearance = useAppearance();
  const { colors, effects } = appearance;
  const { colorScheme } = useColorScheme();
  const half = colorScheme ?? documentHalf();
  // Some WebViews report neither value for this preference. Only an explicit reduction opts out.
  const reduceTransparency = useMediaQuery("(prefers-reduced-transparency: reduce)");

  useStyleSheet("ground", main ? GROUND_SHEET : null);
  useStyleSheet("workspace", main && hasWorkspaceBackdrop(appearance) ? workspace : null);
  useStyleSheet("glow", main && colors.glow ? glow : null);
  useStyleSheet("opacity", main && !reduceTransparency ? opacitySheet(effects, colors) : null);
  useStyleSheet("blur", reduceTransparency ? null : blurSheet(effects));
  useStyleSheet("scanlines", scanlineSheet(effects));
  useWindowOpacity(reduceTransparency ? 1 : effects.window.contentOpacity);
  useMaterial(effects.window.material, main && !reduceTransparency);

  const scheme = colors[half];
  return (
    <>
      {effects.liquidGlass && !reduceTransparency && <LiquidGlass />}
      {main && effects.wave.enabled && effects.wave.strength > 0 && (
        <Wave
          strength={effects.wave.strength}
          period={effects.wave.period}
          accent={scheme.accent}
          accentAlt={scheme.accentAlt}
        />
      )}
    </>
  );
}

// Composite the whole frontend once, above its portals, top-layer dialogs and guest frames.
// Each staged frontend owns its own frame during a live update.
function useWindowOpacity(opacity: number) {
  useLayoutEffect(() => {
    if (opacity === 1) return;
    const frame = window.frameElement as HTMLElement | null;
    const surface = frame ?? document.documentElement;
    const previous = surface.style.opacity;
    const background = surface.style.backgroundImage;
    surface.style.opacity = String(opacity);
    // In a standalone front the body ground would otherwise propagate outside the root group.
    if (!frame) surface.style.backgroundImage = "linear-gradient(transparent, transparent)";
    return () => {
      surface.style.opacity = previous;
      if (!frame) surface.style.backgroundImage = background;
    };
  }, [opacity]);
}

// The provider's answer is undefined for its first frame; `main` has already written the half.
function documentHalf(): "light" | "dark" {
  return document.documentElement.getAttribute("data-color-scheme") === "dark" ? "dark" : "light";
}
