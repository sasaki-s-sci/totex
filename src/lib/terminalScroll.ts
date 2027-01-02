import type { IBuffer, Terminal } from "@xterm/xterm";

// A double-width character may have left the last cell of the preceding row empty.
function wrappedCells(buffer: IBuffer, row: number, cols: number) {
  const last = buffer.getLine(row)?.getCell(cols - 1);
  if (last?.getWidth() !== 1 || last.getChars()) return cols;
  const next = buffer.getLine(row + 1)?.getCell(0);
  return next?.getWidth() === 2 ? cols - 1 : cols;
}

/** Follow the first visible cell through xterm's reflow, including a viewport
 * that starts partway through a long line. A marker on the continuation itself
 * would disappear when a wider grid joins it back to the previous row. */
export function resizeKeepingHistory(terminal: Terminal, resize: () => void) {
  const buffer = terminal.buffer.active;
  if (buffer.type !== "normal" || buffer.viewportY === buffer.baseY) return resize();
  const { cols, rows } = terminal;
  const top = buffer.viewportY;
  let start = top;
  let offset = 0;
  while (start > 0 && buffer.getLine(start)?.isWrapped) {
    start--;
    offset += wrappedCells(buffer, start, cols);
  }
  const marker = terminal.registerMarker(start - buffer.baseY - buffer.cursorY);
  try {
    resize();
    if (terminal.cols === cols && terminal.rows === rows) return;
    let row = Math.max(0, Math.min(marker.line, buffer.baseY));
    while (
      offset > 0 &&
      !marker.isDisposed &&
      row < buffer.baseY &&
      buffer.getLine(row + 1)?.isWrapped
    ) {
      offset -= wrappedCells(buffer, row, terminal.cols);
      if (offset >= 0) row++;
    }
    // The scrollbar still measures from the old top even if the resized
    // buffer has moved. A first scroll also updates its range if it was clamped.
    if (row !== top) terminal.scrollLines(row - top);
    else terminal.scrollToLine(row);
    if (buffer.viewportY !== row) terminal.scrollToLine(row);
  } finally {
    marker.dispose();
  }
}

/** Let xterm capture and release the thumb, but keep a vertical drag vertical.
 * Its Windows drag handler otherwise snaps back when the pointer moves sideways. */
function dragThumb(terminal: Terminal, event: PointerEvent) {
  const thumb = event.target;
  if (
    !(thumb instanceof HTMLElement) ||
    !thumb.matches(".scrollbar.vertical > .slider") ||
    !thumb.hasPointerCapture(event.pointerId)
  )
    return;
  const track = thumb.parentElement;
  if (!track) return;
  const travel = track.getBoundingClientRect().height - thumb.getBoundingClientRect().height;
  const { viewportY, baseY } = terminal.buffer.active;
  if (travel <= 0 || !baseY) return;
  const move = (next: PointerEvent) => {
    if (next.pointerId !== event.pointerId || !(next.buttons & 1)) return;
    next.preventDefault();
    next.stopPropagation();
    const row = viewportY + Math.round(((next.clientY - event.clientY) * baseY) / travel);
    terminal.scrollToLine(Math.max(0, Math.min(row, terminal.buffer.active.baseY)));
  };
  thumb.addEventListener("pointermove", move, true);
  thumb.addEventListener(
    "lostpointercapture",
    () => thumb.removeEventListener("pointermove", move, true),
    { once: true },
  );
}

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
  let historyNeedsRefresh = false;
  const resetIfScrolledBack = () => {
    const buffer = terminal.buffer.active;
    if (buffer.viewportY < buffer.baseY) {
      host.scrollTop = 0;
      if (historyNeedsRefresh) {
        historyNeedsRefresh = false;
        terminal.refresh(0, terminal.rows - 1);
      }
    }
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
  const thumbDown = (event: PointerEvent) => dragThumb(terminal, event);
  const hover = (event: MouseEvent) => {
    // Let links in the grid handle hover first. The SGR mouse reporter
    // installed on the outer element treats even passive movement as input.
    const buffer = terminal.buffer.active;
    if (
      !event.buttons &&
      buffer.viewportY < buffer.baseY &&
      terminal.modes.mouseTrackingMode === "any"
    )
      event.stopImmediatePropagation();
  };
  screen.addEventListener("pointerdown", thumbDown);
  screen.addEventListener("mousemove", hover);
  host.addEventListener("wheel", wheel, { capture: true, passive: false });
  const resized = new ResizeObserver(sync);
  resized.observe(host);
  resized.observe(grid);
  const moved = terminal.onCursorMove(revealCursor);
  const fitted = terminal.onResize(() => {
    // The first view of the resized history may come long after the fit.
    historyNeedsRefresh = true;
    resetIfScrolledBack();
  });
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
      screen.removeEventListener("pointerdown", thumbDown);
      screen.removeEventListener("mousemove", hover);
      host.removeEventListener("wheel", wheel, true);
      screen.style.marginBottom = "";
      screen.style.top = "";
      host.scrollTop = 0;
    },
  };
}
