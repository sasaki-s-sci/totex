import type { Rectangle } from "./layout";

export function canvasGeometry(canvas: Element) {
  const bounds = canvas.getBoundingClientRect();
  const panes: Record<string, Rectangle> = Object.create(null);
  if (bounds.width && bounds.height) {
    for (const pane of canvas.querySelectorAll<HTMLElement>(":scope > [data-canvas-pane]")) {
      // Grid coordinates stay stable while a reflow transform animates the content.
      panes[pane.dataset.canvasPane ?? ""] = {
        left: pane.offsetLeft / bounds.width,
        top: pane.offsetTop / bounds.height,
        width: pane.offsetWidth / bounds.width,
        height: pane.offsetHeight / bounds.height,
      };
    }
  }
  return { aspect: bounds.width / bounds.height || 1, panes };
}
