/** Asked before `typing`: a terminal is xterm's own textarea. */
export function terminal(target: EventTarget | null): boolean {
  return target instanceof HTMLElement && target.closest(".xterm") !== null;
}

export function typing(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return (
    target.isContentEditable ||
    target instanceof HTMLInputElement ||
    target instanceof HTMLTextAreaElement
  );
}

export function reading(target: EventTarget | null): boolean {
  return target instanceof HTMLElement && target.closest(".file-preview") !== null;
}

/** GTK WebKit reports Shift+Tab as "Unidentified" with the physical code "Tab". */
export function tabKey(event: KeyboardEvent): boolean {
  return event.key === "Tab" || event.code === "Tab";
}

export function closeCanvasKey(event: KeyboardEvent): boolean {
  return (
    event.ctrlKey &&
    event.shiftKey &&
    !event.altKey &&
    !event.metaKey &&
    event.key.toLowerCase() === "x"
  );
}
