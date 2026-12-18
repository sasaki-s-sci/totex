import type { Terminal } from "@xterm/xterm";

/** Extra space belongs to the view, never to the shell's output or terminal grid. */
export function registerTerminalScroll(terminal: Terminal, host: HTMLElement) {
  const screen = host.querySelector<HTMLElement>(".xterm");
  const grid = screen?.querySelector<HTMLElement>(".xterm-screen");
  if (!screen || !grid) throw new Error("Terminal must be open before registering scroll space");
  // During a drag the PTY and emulator still use the old grid. Lift it only as
  // far as the cursor needs, keeping scrollback and the user's scroll offset intact.
  let padding = 0;
  let rowHeight = 0;
  let height = 0;
  let lifted = 0;
  const revealCursor = () => {
    const buffer = terminal.buffer.active;
    const bottom = buffer.viewportY < buffer.baseY ? 0 : padding + (buffer.cursorY + 1) * rowHeight;
    // Cursor motion inside the fitted grid needs no style or layout invalidation.
    const lift = Math.max(0, bottom - height);
    if (lift === lifted) return;
    lifted = lift;
    screen.style.top = lift ? `-${lift}px` : "";
  };
  const resetIfScrolledBack = () => {
    const buffer = terminal.buffer.active;
    if (buffer.viewportY < buffer.baseY) host.scrollTop = 0;
    revealCursor();
  };
  // Only a resize or buffer switch changes the extra space. Reading the host height
  // after every write would force layout even for a cursor move in a hidden terminal.
  const sync = () => {
    const enabled = terminal.buffer.active.type === "normal";
    height = host.clientHeight;
    padding = screen.offsetHeight - grid.offsetHeight;
    rowHeight = grid.offsetHeight / terminal.rows;
    screen.style.marginBottom = enabled ? `${height / 2}px` : "0px";
    if (!enabled) host.scrollTop = 0;
    else if (host.scrollTop > height / 2) host.scrollTop = height / 2;
    resetIfScrolledBack();
  };
  const wheel = (event: WheelEvent) => {
    if (event.ctrlKey || event.deltaY === 0 || terminal.modes.mouseTrackingMode !== "none") return;
    if (terminal.buffer.active.type !== "normal") return;
    const buffer = terminal.buffer.active;
    if (host.scrollTop === 0 && (event.deltaY < 0 || buffer.viewportY < buffer.baseY)) return;
    const unit =
      event.deltaMode === 1
        ? host.clientHeight / terminal.rows
        : event.deltaMode === 2
          ? host.clientHeight
          : 1;
    host.scrollTop = Math.max(
      0,
      Math.min(
        host.clientHeight / 2,
        host.scrollTop + event.deltaY * unit * (terminal.options.scrollSensitivity ?? 1),
      ),
    );
    event.preventDefault();
    event.stopPropagation();
  };
  host.addEventListener("wheel", wheel, { capture: true, passive: false });
  const resized = new ResizeObserver(sync);
  resized.observe(host);
  resized.observe(grid);
  const moved = terminal.onCursorMove(revealCursor);
  const fitted = terminal.onResize(revealCursor);
  const switched = terminal.buffer.onBufferChange(sync);
  const scrolled = terminal.onScroll(resetIfScrolledBack);
  sync();
  return {
    dispose() {
      resized.disconnect();
      moved.dispose();
      fitted.dispose();
      switched.dispose();
      scrolled.dispose();
      host.removeEventListener("wheel", wheel, true);
      screen.style.marginBottom = "";
      screen.style.top = "";
      host.scrollTop = 0;
    },
  };
}
