export const ZOOM_EVENT = "totex:zoom";
export type ZoomStep = -1 | 0 | 1;

export function zoomKey(event: KeyboardEvent, allowPlain = false): ZoomStep | null {
  if (!(event.ctrlKey || event.metaKey || allowPlain) || event.altKey || event.isComposing)
    return null;
  // The unshifted plus key is '=' on US keyboards and ';' on JIS keyboards.
  if (
    event.key === "+" ||
    event.key === "=" ||
    (event.ctrlKey && event.key === ";" && event.code === "Semicolon") ||
    event.code === "NumpadAdd"
  )
    return 1;
  if (event.key === "-" || event.code === "NumpadSubtract") return -1;
  return event.key === "0" ? 0 : null;
}

/** With Shift already down, the minus key can produce '_' (US) or '=' (JIS). */
export function paneResizeKey(event: KeyboardEvent): -1 | 1 | null {
  if (!event.ctrlKey || !event.shiftKey || event.altKey || event.metaKey || event.isComposing)
    return null;
  if (event.code === "Minus" || event.key === "_") return -1;
  return zoomKey(event) || null;
}

export function zoomed(value: number, step: ZoomStep): number {
  return step === 0 ? 1 : Math.min(8, Math.max(0.25, value * 1.25 ** step));
}
