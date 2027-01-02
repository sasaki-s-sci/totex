import assert from "node:assert/strict";
import { installCanvasNative } from "./fixtures/canvas-native.mjs";

/** The sidebar owns the terminal's extra scroll space; it never changes the PTY grid. */
export async function verifyTerminalScroll(page, base = "http://127.0.0.1:18422") {
  await installCanvasNative(page);
  // Exercise xterm's Windows scrollbar behavior even on a Linux test host.
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "userAgent", { value: "Mozilla/5.0 (Windows NT 10.0)" });
  });
  await page.setViewportSize({ width: 1200, height: 800 });
  await page.goto(
    `${base}/tests/fixtures/pages.html?canvas&grouped&onlyterminals&terminal-rendering`,
  );
  const host = page.locator('#cli-sidebar [data-terminal="terminal-one"]');
  const rows = host.locator(".xterm-rows");
  const output = (seq, data) =>
    page.evaluate(
      ({ seq, data }) => window.pageEmit("pty:data", { id: "terminal-one", seq, data }),
      { seq, data },
    );
  await host.locator(".xterm-screen").waitFor();
  await page.waitForFunction(() =>
    window.pageCalls.some(({ cmd, args }) => cmd === "pty_resize" && args.id === "terminal-one"),
  );
  await output(1, Array.from({ length: 100 }, (_, i) => `line ${i}\r\n`).join(""));
  await rows.getByText("line 99", { exact: true }).waitFor();
  await host.hover();
  await page.mouse.wheel(0, 10000);
  await page.waitForFunction(() => {
    const host = document.querySelector('#cli-sidebar [data-terminal="terminal-one"]');
    return host.scrollTop >= host.clientHeight / 2 - 20;
  });
  const sizes = await host.evaluate((host) => ({
    height: host.clientHeight,
    offset: host.scrollTop,
    rows: window.pageCalls
      .filter((c) => c.cmd === "pty_resize" && c.args.id === "terminal-one")
      .at(-1).args.rows,
  }));
  assert.ok(sizes.offset <= sizes.height / 2, "Extra scroll stops at half the viewport");
  await output(2, "more output\r\n");
  await rows.getByText("more output", { exact: true }).waitFor();
  assert.equal(
    await host.evaluate((host) => host.scrollTop),
    sizes.offset,
    "Output preserves the extra space",
  );
  await host.locator(".xterm-helper-textarea").focus();
  await page.keyboard.press("Control+2");
  await host.waitFor({ state: "hidden" });
  await output(3, "hidden output\r\n");
  await page.waitForFunction(() => {
    const buffer = window.pageTerminals.get("terminal-one").buffer.active;
    return (
      buffer.getLine(buffer.baseY + buffer.cursorY - 1)?.translateToString(true) === "hidden output"
    );
  });
  await page.keyboard.press("Control+1");
  await rows.getByText("hidden output", { exact: true }).waitFor();
  assert.equal(
    await host.evaluate((host) => host.scrollTop),
    sizes.offset,
    "Output and switching terminals preserve the extra space",
  );
  await page.mouse.wheel(0, -10000);
  await page.waitForFunction(
    () => document.querySelector('#cli-sidebar [data-terminal="terminal-one"]').scrollTop === 0,
  );
  await page.mouse.wheel(0, 10000);
  await output(4, "\x1b[?1049h");
  await page.waitForFunction(
    () => document.querySelector('#cli-sidebar [data-terminal="terminal-one"]').scrollTop === 0,
  );
  assert.equal(
    await host.locator(".xterm").evaluate((node) => node.style.marginBottom),
    "0px",
    "Full-screen apps keep their full viewport",
  );
  await output(5, "\x1b[?1049l");
  await page.waitForFunction(
    () => parseFloat(document.querySelector("#cli-sidebar .xterm").style.marginBottom) > 0,
  );
  assert.equal(
    await host.evaluate(
      () =>
        window.pageCalls
          .filter((c) => c.cmd === "pty_resize" && c.args.id === "terminal-one")
          .at(-1).args.rows,
    ),
    sizes.rows,
    "Scroll space does not resize the shell",
  );
  await output(6, "\x1b[?1003h\x1b[?1006h");
  await page.waitForFunction(
    () => window.pageTerminals.get("terminal-one").modes.mouseTrackingMode === "any",
  );
  const mouseReports = () =>
    page.evaluate(
      () =>
        window.pageCalls.filter(
          ({ cmd, args }) =>
            cmd === "pty_write" && args.id === "terminal-one" && args.data.startsWith("\x1b[<35;"),
        ).length,
    );
  const position = () =>
    page.evaluate(() => window.pageTerminals.get("terminal-one").buffer.active.viewportY);
  const drag = async () => {
    await host.hover();
    const bar = host.locator(".scrollbar.vertical");
    const track = await bar.boundingBox();
    const thumb = await bar.locator(".slider").boundingBox();
    const x = thumb.x + thumb.width / 2;
    const y = track.y + thumb.height / 2 + 55;
    await page.mouse.move(x, thumb.y + thumb.height / 2);
    await page.mouse.down();
    await page.mouse.move(x, y, { steps: 6 });
    return { x, y };
  };
  const live = await position();
  const point = await drag();
  const held = await position();
  assert.ok(held > 0 && held < live, "Drag into scrollback");
  const sent = await mouseReports();
  assert.ok(sent > 0, "Mouse tracking works in the live terminal");
  await page.mouse.up();
  await page.mouse.move(point.x - 40, point.y + 12);
  assert.equal(
    await position(),
    held,
    "Passive mouse tracking after release does not return to the prompt",
  );
  assert.equal(await mouseReports(), sent, "Hovering over history sends no input to the shell");
  await page.evaluate(() => window.pageTerminals.get("terminal-one").scrollToBottom());
  const again = await drag();
  const reading = await position();
  await page.mouse.move(again.x - 175, again.y);
  await page.mouse.up();
  assert.equal(
    await position(),
    reading,
    "Leaving the narrow rail sideways keeps the dragged position",
  );
  await page.mouse.move(again.x - 150, again.y + 20);
  await output(7, "still reading\r\n");
  await page.waitForFunction(
    (live) => window.pageTerminals.get("terminal-one").buffer.active.baseY > live,
    live,
  );
  assert.equal(await position(), reading);
  await page.evaluate(() => window.pageTerminals.get("terminal-one").scrollToTop());
  const first = rows.locator(":scope > div").first();
  await first.getByText("Retained terminal", { exact: true }).waitFor();
  await output(8, Array.from({ length: 1100 }, (_, i) => `log ${i}\r\n`).join(""));
  await page.waitForFunction(() => {
    const buffer = window.pageTerminals.get("terminal-one").buffer.active;
    return (
      buffer.getLine(buffer.baseY + buffer.cursorY - 1)?.translateToString(true) === "log 1099"
    );
  });
  assert.equal(
    await first.textContent(),
    "Retained terminal",
    "Streaming preserves the oldest visible line",
  );
  await host.locator(".xterm-helper-textarea").focus();
  await page.keyboard.press("a");
  await output(9, "following again\r\n");
  await rows.getByText("following again", { exact: true }).waitFor();
  const beforeHover = await mouseReports();
  await host.hover();
  assert.ok((await mouseReports()) > beforeHover, "Mouse tracking resumes at the prompt");
  return "half-screen scroll space, alternate screen, reading history and following live output";
}
