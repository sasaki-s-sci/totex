// Each effect owns its layer for as long as its declaration enables it.
import { useColorScheme } from "@mui/material/styles";
import { useLayoutEffect, useState } from "react";

import { isCardWindow } from "../../lib/thisWindow";
import { hasWorkspaceBackdrop, useAppearance } from "../appearance";
import { blurSheet, GROUND_SHEET, opacitySheet, scanlineSheet } from "./css";
import glow from "./glow.css?inline";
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

  useStyleSheet("ground", main ? GROUND_SHEET : null);
  useStyleSheet("workspace", main && hasWorkspaceBackdrop(appearance) ? workspace : null);
  useStyleSheet("glow", main && colors.glow ? glow : null);
  useStyleSheet("opacity", main ? opacitySheet(effects, colors) : null);
  useStyleSheet("blur", blurSheet(effects));
  useStyleSheet("scanlines", scanlineSheet(effects));
  useWindowOpacity(effects.window.contentOpacity);
  useMaterial(effects.window.material, main);

  if (!main || !effects.wave.enabled || effects.wave.strength <= 0) return null;
  const scheme = colors[half];
  return (
    <Wave
      strength={effects.wave.strength}
      period={effects.wave.period}
      accent={scheme.accent}
      accentAlt={scheme.accentAlt}
    />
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
    const reduced = window.matchMedia("(prefers-reduced-transparency: reduce)");
    const update = () => {
      surface.style.opacity = reduced.matches ? previous : String(opacity);
      // In a standalone front the body ground would otherwise propagate outside the root group.
      if (!frame) {
        surface.style.backgroundImage = reduced.matches
          ? background
          : "linear-gradient(transparent, transparent)";
      }
    };
    update();
    reduced.addEventListener("change", update);
    return () => {
      reduced.removeEventListener("change", update);
      surface.style.opacity = previous;
      if (!frame) surface.style.backgroundImage = background;
    };
  }, [opacity]);
}

// The provider's answer is undefined for its first frame; `main` has already written the half.
function documentHalf(): "light" | "dark" {
  return document.documentElement.getAttribute("data-color-scheme") === "dark" ? "dark" : "light";
}
