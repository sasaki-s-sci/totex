import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { ZOOM_EVENT } from "../lib/zoom";
import { frontInactive } from "../shell/bridge";

export const PAGE_CONTROL = "totex:page-control";

// The signed frontend lives in the shell's document. Only that outer document
// receives the Tauri initialization script on all three desktop platforms.
export const desktop = (window.parent as Window & { isTauri?: boolean }).isTauri === true;

type Bounds = { x: number; y: number; width: number; height: number };
type Page = { url: string; bounds: Bounds | null; zoom: number; reload: number };
const views = new WeakMap<HTMLElement, string>();

// Browser files are not serializable over IPC. Send only their public names,
// MIME types and bytes, never their host paths.
async function encode(file: File) {
  const reader = new FileReader();
  const data = await new Promise<string>((resolve, reject) => {
    reader.onload = () => resolve(String(reader.result).split(",")[1]);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
  return { name: file.name, mime: file.type, data };
}

export async function dropOnPage(
  element: HTMLElement,
  files: File[],
  at: { x: number; y: number },
) {
  const data = await Promise.all(files.map(encode));
  const token = views.get(element);
  const bounds = boundsOf(element);
  if (!token || !bounds || document.elementFromPoint(at.x, at.y) !== element) return;
  await invoke("canvas_webpage_drop", {
    token,
    x: at.x - bounds.x,
    y: at.y - bounds.y,
    files: data,
  });
}

function boundsOf(element: HTMLElement): Bounds | null {
  const canvas = element.closest<HTMLElement>(".session-canvas");
  const expanded = document.querySelector("dialog.canvas-expanded[open]");
  if (
    !canvas?.parentElement ||
    // Let the selection covers receive drags anywhere inside a native page.
    canvas.hasAttribute("data-arranging") ||
    frontInactive() ||
    element.closest("[hidden], [inert], [aria-hidden=true]") ||
    (expanded && !expanded.contains(element)) ||
    document.querySelector(".MuiModal-root:not(.MuiModal-hidden)") ||
    getComputedStyle(element).visibility !== "visible"
  )
    return null;

  const box = element.getBoundingClientRect();
  const panel = document.getElementById("settings-panel")?.getBoundingClientRect();
  if (
    panel &&
    box.left < panel.right &&
    box.right > panel.left &&
    box.top < panel.bottom &&
    box.bottom > panel.top
  )
    return null;

  // Native surfaces sit above the DOM. Reserve the surrounding keyboard
  // highlight, split grips and file drop edges for the window.
  const clip = expanded ? box : canvas.parentElement.getBoundingClientRect();
  const inset = document.documentElement.hasAttribute("data-file-drag")
    ? 24
    : canvas.hasAttribute("data-selecting")
      ? 3
      : 0;
  const left = Math.max(0, clip.left, box.left + Math.max(inset, box.left > clip.left + 1 ? 4 : 0));
  const top = Math.max(0, clip.top, box.top + Math.max(inset, box.top > clip.top + 1 ? 4 : 0));
  const right = Math.min(
    innerWidth,
    clip.right,
    box.right - Math.max(inset, box.right < clip.right - 1 ? 4 : 0),
  );
  const bottom = Math.min(
    innerHeight,
    clip.bottom,
    box.bottom - Math.max(inset, box.bottom < clip.bottom - 1 ? 4 : 0),
  );
  const x = Math.round(left);
  const y = Math.round(top);
  const width = Math.round(right) - x;
  const height = Math.round(bottom) - y;
  return width > 0 && height > 0 ? { x, y, width, height } : null;
}

/** The token is per mount. A late close from an old frontend cannot remove its replacement. */
export function attachPage(
  element: HTMLElement,
  url: string,
  fail: (error: string) => void,
  loaded: () => void,
) {
  const token = crypto.randomUUID();
  views.set(element, token);
  const preview = element.querySelector("img");
  const arranging = () => element.closest(".session-canvas[data-arranging]");
  const clearPreview = () => {
    if (!preview?.hasAttribute("src")) return;
    URL.revokeObjectURL(preview.src);
    preview.removeAttribute("src");
  };
  let last = "";
  let disposed = false;
  let sending = false;
  let visible: Bounds | null = null;
  let next: Page | null | undefined;
  // Keep the latest measurement during a resize. A close always follows an in-flight create.
  const send = async (state: Page | null) => {
    next = state;
    if (sending) return;
    sending = true;
    while (next !== undefined) {
      const page = next;
      next = undefined;
      try {
        // Capture the current scroll position before hiding the native surface.
        // A release or close while the capture is pending supersedes this hide.
        if (visible && page && !page.bounds && preview && arranging()) {
          const box = element.getBoundingClientRect();
          const bytes = await invoke<ArrayBuffer>("canvas_webpage_snapshot", { token }).catch(
            () => null,
          );
          if (disposed || next !== undefined || boundsOf(element)) continue;
          if (bytes?.byteLength && arranging()) {
            // Keep the native insets so the snapshot does not stretch over the grips.
            const { x, y, width, height } = visible;
            preview.style.padding = [
              y - box.top,
              box.right - x - width,
              box.bottom - y - height,
              x - box.left,
            ]
              .map((inset) => `${Math.max(0, Math.round(inset))}px`)
              .join(" ");
            preview.src = URL.createObjectURL(new Blob([bytes], { type: "image/png" }));
          }
        }
        await invoke("canvas_webpage", { token, page });
        visible = page?.bounds ?? null;
        if (!disposed && visible) clearPreview();
      } catch (error) {
        if (!disposed) fail(String(error));
      }
    }
    sending = false;
  };
  let frame = 0;
  const schedule = () => {
    if (!disposed) frame ||= requestAnimationFrame(measure);
  };
  const measure = () => {
    frame = 0;
    const bounds = boundsOf(element);
    // A tab switch or popup can end placement while bounds stay null.
    if (!bounds && !arranging()) clearPreview();
    if (!bounds && !last) return;
    const zoom = Number(element.dataset.zoom);
    const reload = Number(element.dataset.reload);
    const key = JSON.stringify([bounds, zoom, reload]);
    if (key !== last) {
      last = key;
      void send({ url, bounds, zoom, reload });
    }
    // Pane removal and tab switching animate transforms without a resize event.
    for (const ancestor of [element.closest(".canvas-pane"), element.closest(".session-canvas")]) {
      if (ancestor?.getAnimations().some((animation) => animation.playState === "running"))
        schedule();
    }
  };
  const resize = new ResizeObserver(schedule);
  resize.observe(element);
  const changes = new MutationObserver(schedule);
  for (let node: HTMLElement | null = element; node; node = node.parentElement)
    changes.observe(node, { attributes: true, childList: true });
  if (window.frameElement) changes.observe(window.frameElement, { attributes: true });
  const overlays = new MutationObserver(schedule);
  overlays.observe(document.body, {
    subtree: true,
    attributes: true,
    attributeFilter: ["open", "data-file-drag"],
  });
  const moved = (event: PointerEvent) => {
    if (event.buttons && document.getElementById("settings-panel")) schedule();
  };
  window.addEventListener("pointermove", moved);
  window.addEventListener("resize", schedule);
  const events = listen<string>(`canvas:webpage:${token}`, ({ payload }) => {
    if (disposed || !boundsOf(element)) return;
    if (payload === "loaded") loaded();
    else if (payload === "drag" || payload === "leave") {
      element.dispatchEvent(
        new CustomEvent("totex:frame-file-hover", { bubbles: true, detail: payload === "drag" }),
      );
    } else if (
      payload === "focus" ||
      payload === "menu" ||
      payload === "select" ||
      payload === "resize"
    ) {
      element.dispatchEvent(new CustomEvent(PAGE_CONTROL, { bubbles: true, detail: payload }));
    } else if (payload === "larger" || payload === "smaller" || payload === "reset") {
      const step = payload === "larger" ? 1 : payload === "smaller" ? -1 : 0;
      element.dispatchEvent(new CustomEvent(ZOOM_EVENT, { bubbles: true, detail: step }));
    }
  });
  schedule();
  return () => {
    disposed = true;
    clearPreview();
    views.delete(element);
    cancelAnimationFrame(frame);
    changes.disconnect();
    overlays.disconnect();
    resize.disconnect();
    window.removeEventListener("pointermove", moved);
    window.removeEventListener("resize", schedule);
    void events.then((stop) => stop()).catch(() => undefined);
    if (last) void send(null);
  };
}
