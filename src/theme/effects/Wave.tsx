import { type CSSProperties, useEffect, useRef } from "react";
import { createPortal } from "react-dom";

export interface WaveProps {
  strength: number;
  /** Seconds for the tint to move to the other accent and back. */
  period: number;
  accent: string;
  accentAlt: string;
}

/** Vary one tint over time so every part of the workspace has the same ground. */
export function Wave({ strength, period, accent, accentAlt }: WaveProps) {
  const layer = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const element = layer.current;
    if (!element) return;
    const settle = () => {
      element.style.animationPlayState =
        !document.hidden && document.hasFocus() ? "running" : "paused";
    };
    settle();
    window.addEventListener("focus", settle);
    window.addEventListener("blur", settle);
    document.addEventListener("visibilitychange", settle);
    return () => {
      window.removeEventListener("focus", settle);
      window.removeEventListener("blur", settle);
      document.removeEventListener("visibilitychange", settle);
    };
  }, []);

  const tint = (color: string) => `color-mix(in srgb, ${color} ${strength * 18}%, transparent)`;
  return createPortal(
    <div
      ref={layer}
      aria-hidden
      data-effects="wave"
      style={
        {
          "--wave-from": tint(accent),
          "--wave-to": tint(accentAlt),
          animationDuration: `${period}s`,
        } as CSSProperties
      }
    />,
    document.body,
  );
}
