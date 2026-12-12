import { type CSSProperties, useEffect, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { Frame } from "../../../marks";
import { ModelAxes } from "./ModelAxes";

export const defaultLight = { brightness: 100, direction: 0, ambient: 100 };
const adjustments = [
  {
    key: "brightness",
    min: 0,
    max: 300,
    unit: "%",
    icon: (
      <>
        <circle cx="12" cy="12" r="8" />
        <path d="M12 4a8 8 0 0 1 0 16Z" fill="currentColor" />
      </>
    ),
  },
  {
    key: "direction",
    min: -180,
    max: 180,
    unit: "°",
    icon: (
      <>
        <circle cx="12" cy="12" r="10" />
        <path d="m17 7-3 7-7 3 3-7zM10 10l4 4" />
      </>
    ),
  },
  {
    key: "ambient",
    min: 0,
    max: 300,
    unit: "%",
    icon: <path d="M2 15h20M5 15a7 7 0 0 1 14 0m-12 4h10M12 2v2M3 6l2 2m16-2-2 2" />,
  },
] as const;

export type ModelActions = {
  controls: OrbitControls;
  fit: () => void;
  lighting?: (settings: typeof defaultLight) => void;
  wireframe?: (enabled: boolean) => void;
  grid: (visible: boolean) => void;
};

export function ModelTools({
  name,
  actions,
  hidden,
}: {
  name: string;
  actions: ModelActions;
  hidden: boolean;
}) {
  const { t } = useTranslation();
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const id = useId();
  const [open, setOpen] = useState(false);
  const [light, setLight] = useState(defaultLight);
  const [overlays, setOverlays] = useState({ wireframe: false, grid: false });

  useEffect(() => {
    const tools = root.current;
    if (!open || hidden || !tools) return;
    if (trigger.current?.matches(":focus-visible"))
      tools.querySelector("input")?.focus({ preventScroll: true });
    const outside = (event: Event) => {
      if (event.target instanceof Node && !tools.contains(event.target)) setOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      // Dismiss the controls before Escape closes an expanded viewer.
      event.preventDefault();
      event.stopPropagation();
      setOpen(false);
      trigger.current?.focus({ preventScroll: true });
    };
    document.addEventListener("pointerdown", outside, true);
    document.addEventListener("focusin", outside, true);
    tools.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", outside, true);
      document.removeEventListener("focusin", outside, true);
      tools.removeEventListener("keydown", onKeyDown);
    };
  }, [hidden, open]);

  const adjust = (next: typeof light) => {
    setLight(next);
    actions.lighting?.(next);
  };
  const lighting = t("filePreview.modelTools.lighting");
  const reset = t("filePreview.modelTools.resetLighting");
  const fit = t("filePreview.fitView");

  return (
    <div className="model-tools" ref={root} hidden={hidden}>
      <span className="model-tools__name" aria-hidden="true">
        {name}
      </span>
      <div className="model-tools__bar">
        {actions.lighting && (
          <button
            ref={trigger}
            type="button"
            aria-label={lighting}
            title={lighting}
            aria-expanded={open}
            aria-controls={open ? id : undefined}
            onClick={(event) => {
              event.currentTarget.focus({ preventScroll: true });
              setOpen(!open);
            }}
          >
            <Frame size={16}>
              <circle cx="12" cy="12" r="4.5" />
              <path d="M12 1v3m0 16v3M1 12h3m16 0h3M4 4l2.3 2.3m11.4 11.4L20 20M4 20l2.3-2.3M17.7 6.3 20 4" />
            </Frame>
          </button>
        )}
        {(["wireframe", "grid"] as const).map((key) => {
          const toggle = actions[key];
          if (!toggle) return null;
          const label = t(`filePreview.modelTools.${key}`);
          return (
            <button
              key={key}
              type="button"
              title={label}
              aria-label={label}
              aria-pressed={overlays[key]}
              onClick={() => {
                const enabled = !overlays[key];
                setOverlays({ ...overlays, [key]: enabled });
                toggle(enabled);
              }}
            >
              <Frame size={16}>
                {key === "wireframe" ? (
                  <path d="M12 2 2 19l14 3 6-12zM2 19l20-9M12 2l4 20" />
                ) : (
                  <path d="M6 5h12l5 14H1zM4.7 9h14.6M3.3 13h17.4M10 5 8 19M14 5l2 14" />
                )}
              </Frame>
            </button>
          );
        })}
        <span className="model-tools__divider" />
        <button type="button" title={fit} aria-label={fit} onClick={actions.fit}>
          <Frame size={16}>
            <path d="M3 9V3h6m6 0h6v6m0 6v6h-6M9 21H3v-6" />
            <circle cx="12" cy="12" r="3.5" />
          </Frame>
        </button>
      </div>
      {open && (
        <div className="model-tools__panel" id={id}>
          {adjustments.map(({ key, min, max, unit, icon }) => {
            const label = t(`filePreview.modelTools.${key}`);
            const value = `${light[key]}${unit}`;
            const level = ((light[key] - min) / (max - min)) * 100;
            return (
              <label key={key} title={label}>
                <Frame size={15}>{icon}</Frame>
                <input
                  type="range"
                  min={min}
                  max={max}
                  step={5}
                  value={light[key]}
                  aria-label={label}
                  aria-valuetext={value}
                  style={{ "--level": `${level}%` } as CSSProperties}
                  onChange={(event) => adjust({ ...light, [key]: event.target.valueAsNumber })}
                />
                <span aria-hidden="true">{value}</span>
              </label>
            );
          })}
          <button
            type="button"
            title={reset}
            aria-label={reset}
            onClick={() => adjust(defaultLight)}
          >
            <Frame size={15}>
              <path d="M3 5v6h6M3.3 11a9 9 0 1 1 2 7" />
            </Frame>
          </button>
        </div>
      )}
      <ModelAxes controls={actions.controls} />
    </div>
  );
}
