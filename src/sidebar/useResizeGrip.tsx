import { Box } from "@mui/material";
import {
  type KeyboardEvent,
  type PointerEvent,
  type RefObject,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";

const KEY_STEP = 16;
const drags = new Map<HTMLElement, AbortSignal>();

/** A pause between pointer moves does not mean a sidebar's width is final. */
export function deferDuringSidebarResize(element: HTMLElement, resume: () => void): boolean {
  for (const [panel, drag] of drags) {
    if (!panel.contains(element)) continue;
    drag.addEventListener("abort", resume, { once: true });
    return true;
  }
  return false;
}

type Options = {
  open: boolean;
  min: number;
  initial: number;
  /**
   * `start` is a grip on the left edge (dragging left widens), `end` on the right (dragging left
   * narrows).
   */
  side: "start" | "end";
  storageKey: string;
  element: RefObject<HTMLElement | null>;
};

function stored(key: string, initial: number) {
  try {
    const held = Number(localStorage.getItem(key));
    if (Number.isFinite(held) && held > 0) return held;
  } catch {}
  return initial;
}

function followWindow(panel: HTMLElement, width: number) {
  const available = panel.parentElement?.clientWidth;
  if (available) panel.style.setProperty("--sidebar-share", `calc(100% * ${width} / ${available})`);
}

/**
 * The width is written straight to the element during the drag and handed to React at rest: a
 * pointer reports far more often than a layout is worth.
 */
export function useResizeGrip({ min, initial, open, side, storageKey, element }: Options) {
  const [width, setWidth] = useState(() => Math.max(min, stored(storageKey, initial)));
  const finishResize = useRef<(() => void) | null>(null);

  useEffect(() => () => finishResize.current?.(), []);

  const remember = useCallback(
    (next: number) => {
      // Minimize and restore can briefly report a viewport only a few pixels wide.
      if (next < min) return;
      setWidth(next);
      try {
        localStorage.setItem(storageKey, String(next));
      } catch {}
    },
    [min, storageKey],
  );

  useLayoutEffect(() => {
    const panel = element.current;
    if (panel) followWindow(panel, Number.parseFloat(panel.style.width));
  }, [element]);

  // Keep the actual border-box sizes so expanding the window gives the extra space to the canvas.
  useLayoutEffect(() => {
    const panel = element.current;
    const workspace = panel?.parentElement;
    if (!panel || !workspace) return;
    const property = side === "end" ? "--folder-width" : "--terminal-width";
    const observer = new ResizeObserver(([entry]) => {
      const requested = Number.parseFloat(panel.style.width);
      const actual = entry.borderBoxSize[0].inlineSize;
      // Collapsed terminals still have a grid but take up no space in the title bar.
      if (open) workspace.style.setProperty(property, `${actual}px`);
      if (actual > 0 && actual < requested - 0.02) remember(actual);
    });
    observer.observe(panel, { box: "border-box" });
    return () => {
      observer.disconnect();
      workspace.style.removeProperty(property);
    };
  }, [element, open, remember, side]);

  // The canvas is the only flexible space a manual resize can take from the other columns.
  const resizeTo = useCallback(
    (panel: HTMLElement, requested: number) => {
      const center = panel.parentElement?.querySelector(":scope > main");
      const current = panel.getBoundingClientRect().width;
      const available = current + (center?.getBoundingClientRect().width ?? 0);
      if (available < min) return current;
      const next = Math.min(available, Math.max(min, requested));
      followWindow(panel, next);
      panel.style.width = `${next}px`;
      return next;
    },
    [min],
  );

  // A grip on the left edge grows the panel as the pointer goes left.
  const sign = side === "start" ? -1 : 1;

  const startResize = useCallback(
    (event: PointerEvent<HTMLDivElement>) => {
      const panel = element.current;
      if (!panel || event.button !== 0 || !event.isPrimary) return;
      event.preventDefault();
      finishResize.current?.();
      const source = event.currentTarget;
      const pointerId = event.pointerId;
      const origin = event.clientX;
      const originWidth = panel.getBoundingClientRect().width;
      const listeners = new AbortController();
      const options = { signal: listeners.signal };

      const finish = () => {
        drags.delete(panel);
        listeners.abort();
        finishResize.current = null;
        if (source.hasPointerCapture(pointerId)) source.releasePointerCapture(pointerId);
        const actual = panel.getBoundingClientRect().width;
        if (actual > 0) remember(actual);
      };

      const onMove = (move: globalThis.PointerEvent) => {
        if (move.pointerId !== pointerId) return;
        if (!(move.buttons & 1)) return finish();
        resizeTo(panel, originWidth + sign * (move.clientX - origin));
      };
      const onEnd = (end: globalThis.PointerEvent) => {
        if (end.pointerId === pointerId) finish();
      };

      // Keep receiving the release over embedded pages and outside the panel.
      source.setPointerCapture(pointerId);
      drags.set(panel, listeners.signal);
      finishResize.current = finish;
      source.addEventListener("lostpointercapture", onEnd, options);
      window.addEventListener("pointermove", onMove, options);
      window.addEventListener("pointerup", onEnd, options);
      window.addEventListener("pointercancel", onEnd, options);
      window.addEventListener("blur", finish, options);
    },
    [element, remember, resizeTo, sign],
  );

  const resizeByKey = useCallback(
    (event: KeyboardEvent<HTMLDivElement>) => {
      const panel = element.current;
      if (!panel || (event.key !== "ArrowLeft" && event.key !== "ArrowRight")) return;
      event.preventDefault();
      const towards = event.key === "ArrowLeft" ? -1 : 1;
      remember(resizeTo(panel, panel.getBoundingClientRect().width + sign * towards * KEY_STEP));
    },
    [element, remember, resizeTo, sign],
  );

  // One bundle, so the side drawn cannot drift from the side measured.
  return { width, grip: { side, onPointerDown: startResize, onKeyDown: resizeByKey } };
}

type GripProps = {
  label: string;
  side: "start" | "end";
  onPointerDown: (event: PointerEvent<HTMLDivElement>) => void;
  onKeyDown: (event: KeyboardEvent<HTMLDivElement>) => void;
};

/** A transparent resize target along the panel's edge. */
export function ResizeGrip({ label, side, onPointerDown, onKeyDown }: GripProps) {
  return (
    <Box
      role="separator"
      tabIndex={0}
      aria-label={label}
      aria-orientation="vertical"
      onPointerDown={onPointerDown}
      onKeyDown={onKeyDown}
      sx={{
        position: "absolute",
        top: 0,
        ...(side === "start" ? { left: 0 } : { right: 0 }),
        width: 6,
        height: "100%",
        cursor: "col-resize",
        zIndex: 3,
        touchAction: "none",
        userSelect: "none",
        outline: "none",
        "&:hover, &:focus-visible, &:active": {
          boxShadow: `inset ${side === "start" ? 2 : -2}px 0 var(--mui-palette-primary-main)`,
        },
      }}
    />
  );
}
