import { type RefObject, useLayoutEffect, useState } from "react";
import { canvasGeometry } from "./geometry";
import {
  type CanvasSplit,
  type Edge,
  fitSplit,
  moveSplit,
  type PaneDrop,
  paneDropAt,
  type Rectangle,
  reconcileSplit,
  splitRects,
  tileSplit,
} from "./layout";
import type { CanvasPane } from "./model";
import type { useCanvases } from "./useCanvases";

/** Follow the pointer with the mounted pane and change grid slots only on release. */
export function PaneDrag({
  host,
  id,
  panes,
  tree,
  arrange,
}: {
  host: RefObject<HTMLElement | null>;
  id: string;
  panes: CanvasPane[];
  tree?: CanvasSplit;
  arrange: ReturnType<typeof useCanvases>["arrange"];
}) {
  const [preview, setPreview] = useState<(Rectangle & { edge?: Edge }) | null>(null);
  useLayoutEffect(() => {
    const canvas = host.current;
    if (!canvas) return;
    let cancel: (() => void) | undefined;
    const start = (event: PointerEvent) => {
      const cover = event.target;
      if (
        cancel ||
        event.button !== 0 ||
        !(event.buttons & 1) ||
        !event.isPrimary ||
        !(cover instanceof HTMLElement) ||
        !cover.matches(".canvas-select-cover")
      )
        return;
      const pane = cover.closest<HTMLElement>("[data-canvas-pane]");
      const source = pane?.dataset.canvasPane;
      if (!pane || !source) return;
      event.preventDefault();
      event.stopPropagation();
      pane.focus({ preventScroll: true });
      const bounds = canvas.getBoundingClientRect();
      const geometry = canvasGeometry(canvas);
      const ids = panes.map((pane) => pane.id);
      const initial = tree ? reconcileSplit(tree, [], ids) : tileSplit(ids, geometry.aspect);
      if (!initial) return;
      const fitted = fitSplit(initial, geometry.panes);
      const slots = splitRects(fitted);
      const { pointerId, clientX, clientY } = event;
      const listeners = new AbortController();
      const options = { signal: listeners.signal };
      const finish = () => {
        listeners.abort();
        cancel = undefined;
        setPreview(null);
        pane.style.transform = "";
        delete pane.dataset.moving;
        if (cover.hasPointerCapture(pointerId)) cover.releasePointerCapture(pointerId);
      };
      cancel = finish;
      let last: PaneDrop | null = null;
      let next: CanvasSplit | null = null;
      const project = (point: PointerEvent) => {
        const dx = point.clientX - clientX;
        const dy = point.clientY - clientY;
        if (!pane.dataset.moving) {
          if (Math.hypot(dx, dy) < 5) return;
          pane.dataset.moving = "true";
        }
        pane.style.transform = `translate(${dx}px, ${dy}px)`;
        const drop = paneDropAt(slots, source, bounds, point);
        if (last?.target === drop?.target && last?.edge === drop?.edge) return;
        last = drop;
        next = drop && moveSplit(fitted, source, drop);
        setPreview(next ? { ...splitRects(next)[source], edge: drop?.edge } : null);
      };
      cover.setPointerCapture(pointerId);
      cover.addEventListener("mousedown", (down) => down.preventDefault(), options);
      cover.addEventListener("lostpointercapture", finish, options);
      window.addEventListener("resize", finish, options);
      window.addEventListener(
        "pointermove",
        (move) => {
          if (move.pointerId !== pointerId) return;
          if (!(move.buttons & 1)) return finish();
          project(move);
        },
        options,
      );
      window.addEventListener(
        "pointerup",
        (end) => {
          if (end.pointerId !== pointerId) return;
          project(end);
          finish();
          if (next) arrange(id, panes, next);
        },
        options,
      );
      window.addEventListener(
        "pointercancel",
        (end) => {
          if (end.pointerId === pointerId) finish();
        },
        options,
      );
    };
    canvas.addEventListener("pointerdown", start);
    // After a native file drop WebKit can report the next button press as a pointermove.
    canvas.addEventListener("pointermove", start);
    return () => {
      canvas.removeEventListener("pointerdown", start);
      canvas.removeEventListener("pointermove", start);
      cancel?.();
    };
  }, [host, id, panes, tree, arrange]);

  if (!preview) return null;
  return (
    <div
      className="canvas-drop-preview"
      aria-hidden
      data-edge={preview.edge}
      style={{
        left: `${preview.left * 100}%`,
        top: `${preview.top * 100}%`,
        width: `${preview.width * 100}%`,
        height: `${preview.height * 100}%`,
      }}
    />
  );
}
