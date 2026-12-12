import assert from "node:assert/strict";
import { installCanvasNative } from "./fixtures/canvas-native.mjs";

/** The sidebar owns the terminal's extra scroll space; it never changes the PTY grid. */
export async function verifyTerminalScroll(page, base = "http://127.0.0.1:18422") {
  await installCanvasNative(page);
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
  return "half-screen scroll space, output, reverse scrolling, alternate screen, unchanged shell size";
}
