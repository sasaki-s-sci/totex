import { dropEdge } from "../canvas/layout";
import type { FileDropContext } from "./filePreview";

type Point = { x: number; y: number };

export type CanvasDrop = { context: FileDropContext; host: Element };

export function canvasDropTarget(target: Element | null, at: Point): CanvasDrop | null {
  if (target?.closest(".canvas-header-space")) {
    const canvas = target
      .closest("main")
      ?.querySelector<HTMLElement>("[data-session-canvas]:not([hidden])");
    return {
      context: { sessionId: canvas?.dataset.sessionCanvas, replace: false },
      host: canvas ?? target,
    };
  }
  const canvas =
    target?.closest<HTMLElement>("[data-session-canvas]") ??
    target?.closest<HTMLElement>(".terminal-canvases");
  if (!canvas) return null;
  const sessionId = canvas.dataset.sessionCanvas;
  if (!sessionId) return { context: {}, host: canvas };
  const selector = "[data-canvas-pane]";
  // Divider handles sit above pane edges, so resolve the pane underneath by position too.
  const pane =
    target?.closest<HTMLElement>(selector) ??
    [...canvas.querySelectorAll<HTMLElement>(`:scope > ${selector}`)].find((element) => {
      const rect = element.getBoundingClientRect();
      return (
        at.x >= rect.left - 1 &&
        at.x <= rect.right + 1 &&
        at.y >= rect.top - 1 &&
        at.y <= rect.bottom + 1
      );
    });
  const expanded = pane?.querySelector("dialog[open]");
  const edgeAt = (element: Element) => {
    const rect = element.getBoundingClientRect();
    return dropEdge(at.x - rect.left, at.y - rect.top, rect.width, rect.height, 24);
  };
  const outerEdge = !expanded && edgeAt(canvas);
  if (outerEdge) return { context: { sessionId, edge: outerEdge }, host: canvas };
  const host = expanded ?? pane ?? canvas;
  const edge = pane ? (edgeAt(host) ?? undefined) : undefined;
  // A filled page owns its center; only its edges add another page.
  if (pane && !edge && pane.dataset.canvasKind !== "empty") return null;
  return {
    context: {
      sessionId,
      paneId: pane?.dataset.canvasPane,
      replace: false,
      edge,
    },
    host,
  };
}
