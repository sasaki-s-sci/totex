import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { installCanvasNative } from "./fixtures/canvas-native.mjs";

async function assertTextFillsPane(pane) {
  const layout = await pane.evaluate((element) => {
    const viewport = element.querySelector(".canvas-pane-content");
    const text = element.querySelector(
      ".canvas-code, .file-preview__markdown, .file-preview__text",
    );
    const bounds = viewport.getBoundingClientRect();
    return {
      gap: bounds.right - text.getBoundingClientRect().right,
      overflow: viewport.scrollWidth - viewport.clientWidth,
      rightEdgeReceivesInput: text.contains(
        document.elementFromPoint(bounds.right - 8, bounds.top + 18),
      ),
    };
  });
  assert.ok(Math.abs(layout.gap) <= 1, `Text ends ${layout.gap}px from the pane edge`);
  assert.ok(layout.overflow <= 1, "Zoomed text fits without horizontal pane scrolling");
  assert.ok(layout.rightEdgeReceivesInput, "The right edge belongs to the text");
}

export async function verifyResourceZoom(page, base = "http://127.0.0.1:18426") {
  await installCanvasNative(page);
  await page.addInitScript({
    content: await readFile(
      new URL("../src-tauri/src/frame_context_menu.js", import.meta.url),
      "utf8",
    ),
  });
  await page.addInitScript(() => {
    if (window.top !== window) return;
    window.canvasStates["terminal-one"].panes = [
      { id: "code", kind: "code", text: "const answer = 42;", language: "js" },
      { id: "markdown", kind: "markdown", text: "# A document\n\nReadable content" },
      { id: "file", kind: "file", path: "/tmp/note.txt" },
      { id: "movie", kind: "video", src: "http://127.0.0.1:18424/movie.mp4" },
      { id: "frame", kind: "iframe", url: "http://127.0.0.1:18424/live" },
    ];
  });
  await page.goto(`${base}/tests/fixtures/pages.html?canvas&grouped&onlyterminals&terminal-resize`);
  await page.locator('[data-canvas-pane="file"]').getByRole("textbox").waitFor();
  const viewport = await page.evaluate(() => [innerWidth, innerHeight, visualViewport.scale]);
  const tab = page.locator('.canvas-tab[data-active] [role="tab"]');
  const markdown = page.locator('[data-canvas-pane="markdown"]');
  await markdown.locator("h1").click();
  await tab.click();
  await page.keyboard.press("Control+Shift+Equal");
  await markdown.locator('.canvas-pane-zoom[data-zoom="1.25"]').waitFor();
  await page.keyboard.press("Control+-");
  await markdown.locator('.canvas-pane-zoom[data-zoom="1"]').waitFor();
  await page.keyboard.press("Control+Semicolon");
  await markdown.locator('.canvas-pane-zoom[data-zoom="1.25"]').waitFor();
  await page.keyboard.press("Control+0");
  await markdown.locator('.canvas-pane-zoom[data-zoom="1"]').waitFor();
  for (const id of ["code", "markdown", "file", "movie"]) {
    const pane = page.locator(`[data-canvas-pane="${id}"]`);
    const target = id === "file" ? pane.getByRole("textbox") : pane;
    await target.focus();
    await page.keyboard.press("Control+=");
    await page.waitForFunction(
      (id) =>
        document.querySelector(`[data-canvas-pane="${id}"] .canvas-pane-zoom`).dataset.zoom ===
        "1.25",
      id,
    );
    if (id !== "movie") await assertTextFillsPane(pane);
    await page.keyboard.press("Control+-");
    await page.keyboard.press("Control+-");
    await page.waitForFunction(
      (id) =>
        document.querySelector(`[data-canvas-pane="${id}"] .canvas-pane-zoom`).dataset.zoom ===
        "0.8",
      id,
    );
    if (id !== "movie") await assertTextFillsPane(pane);
    await page.keyboard.press("Control+0");
    await page.waitForFunction(
      (id) =>
        document.querySelector(`[data-canvas-pane="${id}"] .canvas-pane-zoom`).dataset.zoom === "1",
      id,
    );
  }
  const framed = page.locator('[data-canvas-pane="frame"]');
  const button = framed
    .frameLocator(".canvas-frame")
    .frameLocator("iframe")
    .getByRole("button", { name: "Count 0", exact: true });
  await button.click();
  const frame = page.frame({ url: "http://127.0.0.1:18424/live" });
  const mount = await frame.evaluate(() => window.canvasFixtureMount);
  await page.keyboard.press("Control+=");
  await page.waitForFunction(
    () =>
      document.querySelector('[data-canvas-pane="frame"] .canvas-pane-zoom').dataset.zoom ===
      "1.25",
  );
  assert.equal(await frame.evaluate(() => window.canvasFixtureMount), mount);
  // The frame posts the reset asynchronously and must still have focus when it arrives.
  await page.keyboard.press("Control+0");
  await framed.locator('.canvas-pane-zoom[data-zoom="1"]').waitFor();
  await framed.focus();
  const terminal = page.locator('[data-terminal-shown="true"]');
  await terminal.locator(".xterm-helper-textarea").focus();
  const font = await page.evaluate(() => window.pageTerminals.get("terminal-one").options.fontSize);
  const writes = await page.evaluate(
    () => window.pageCalls.filter(({ cmd }) => cmd === "pty_write").length,
  );
  await page.locator('.canvas-tab[data-active] [aria-pressed="true"]').click();
  await page.keyboard.press("Control+=");
  await page.waitForFunction(
    (font) => window.pageTerminals.get("terminal-one").options.fontSize > font,
    font,
  );
  assert.equal(await framed.locator(".canvas-pane-zoom").getAttribute("data-zoom"), "1");
  await page.keyboard.press("Control+0");
  await page.waitForFunction(
    (font) => window.pageTerminals.get("terminal-one").options.fontSize === font,
    font,
  );
  await terminal.locator(".xterm-helper-textarea").focus();
  await page.keyboard.press("Control+Semicolon");
  await page.waitForFunction(
    (font) => window.pageTerminals.get("terminal-one").options.fontSize > font,
    font,
  );
  await page.keyboard.press("Control+-");
  await page.keyboard.press("Control+-");
  await page.waitForFunction(
    (font) => window.pageTerminals.get("terminal-one").options.fontSize < font,
    font,
  );
  await page.keyboard.press("Control+0");
  await page.waitForFunction(
    (font) => window.pageTerminals.get("terminal-one").options.fontSize === font,
    font,
  );

  const before = await page.evaluate(() => {
    const first = window.pageTerminals.get("terminal-one");
    const second = window.pageTerminals.get("terminal-two");
    return { rows: first.rows, cols: first.cols, otherFont: second.options.fontSize };
  });
  await page.keyboard.press("Control+=");
  await page.waitForFunction(
    ({ rows, cols, font }) => {
      const term = window.pageTerminals.get("terminal-one");
      const size = window.pageCalls.findLast(
        ({ cmd, args }) => cmd === "pty_resize" && args.id === "terminal-one",
      )?.args;
      return (
        term.options.fontSize > font &&
        term.rows < rows &&
        term.cols < cols &&
        size?.rows === term.rows &&
        size.cols === term.cols
      );
    },
    { ...before, font },
  );
  assert.equal(await framed.locator(".canvas-pane-zoom").getAttribute("data-zoom"), "1");
  await page.keyboard.down("Control");
  await page.keyboard.down("Tab");
  await framed.locator(".canvas-select-cover").waitFor();
  assert.ok(await framed.evaluate((node) => node === document.activeElement));
  assert.equal(
    await terminal.evaluate((node) => getComputedStyle(node, "::after").borderTopStyle),
    "none",
  );
  await page.keyboard.press("Shift+Equal");
  await framed.locator('.canvas-pane-zoom[data-zoom="1.25"]').waitFor();
  await page.keyboard.up("Tab");
  await page.keyboard.up("Control");
  await terminal.locator(".xterm-helper-textarea:focus").waitFor({ state: "attached" });
  await page.keyboard.press("Control+2");
  await page.locator('[data-terminal="terminal-two"][data-terminal-shown="true"]').waitFor();
  assert.equal(
    await page.evaluate(() => window.pageTerminals.get("terminal-two").options.fontSize),
    before.otherFont,
  );
  await page.keyboard.press("Control+1");
  await page.locator('[data-terminal="terminal-one"][data-terminal-shown="true"]').waitFor();
  await page.keyboard.down("Control");
  await page.keyboard.down("Tab");
  await page.keyboard.press("NumpadSubtract");
  await framed.locator('.canvas-pane-zoom[data-zoom="1"]').waitFor();
  await page.keyboard.up("Tab");
  await page.keyboard.up("Control");
  await page.keyboard.press("Control+NumpadSubtract");
  await page.waitForFunction(
    (font) => window.pageTerminals.get("terminal-one").options.fontSize === font,
    font,
  );
  assert.equal(
    await page.evaluate(() => window.pageCalls.filter(({ cmd }) => cmd === "pty_write").length),
    writes,
  );
  assert.deepEqual(
    await page.evaluate(() => [innerWidth, innerHeight, visualViewport.scale]),
    viewport,
  );
  return {
    text: true,
    code: true,
    markdown: true,
    video: true,
    iframe: true,
    terminal: true,
    pageSizeStable: true,
  };
}
