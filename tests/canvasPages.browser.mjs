import assert from "node:assert/strict";
import { installCanvasNative } from "./fixtures/canvas-native.mjs";

export async function verifyCanvasPages(page, base = "http://127.0.0.1:18426") {
  await installCanvasNative(page);
  await page.addInitScript(() => {
    if (window.top !== window) return;
    window.canvasStates["terminal-one"].panes = [
      { id: "source", kind: "file", path: "/tmp/note.txt", title: "Notes" },
      { id: "blank", kind: "empty" },
    ];
    window.canvasStates["terminal-two"].panes = [];
    const invoke = window.__TAURI_INTERNALS__.invoke;
    window.__TAURI_INTERNALS__.invoke = async (cmd, args = {}) => {
      if (cmd === "plugin:clipboard-manager|write_text" && window.refuseCopy)
        throw new Error("Clipboard unavailable");
      return invoke(cmd, args);
    };
  });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`${base}/tests/fixtures/pages.html?canvas&grouped&onlyterminals`);
  await page.locator('[data-canvas-pane="source"]').focus();
  await page.keyboard.press("Shift+F10");
  for (const [label, value] of [
    ["Copy name", "note.txt"],
    ["Copy path", "/tmp/note.txt"],
  ]) {
    for (const role of ["menuitem", "button"]) {
      assert.equal(
        await page
          .getByRole(role, { name: label, exact: true })
          .evaluate(
            (control) =>
              document.getElementById(control.getAttribute("aria-describedby"))?.textContent,
          ),
        value,
      );
    }
  }
  await page.getByRole("button", { name: "Copy name", exact: true }).click();
  await page.getByRole("button", { name: "Copy path", exact: true }).click();
  assert.deepEqual(
    await page.evaluate(() =>
      window.pageCalls
        .filter(({ cmd }) => cmd === "plugin:clipboard-manager|write_text")
        .map(({ args }) => args.text),
    ),
    ["note.txt", "/tmp/note.txt"],
  );
  await page.evaluate(() => {
    window.refuseCopy = true;
  });
  await page.getByRole("button", { name: "Copy path", exact: true }).click();
  await page.getByText("Could not copy. Try again.", { exact: true }).waitFor();
  await page.evaluate(() => {
    window.refuseCopy = false;
  });
  await page.keyboard.press("Escape");

  await page.locator('[data-canvas-pane="source"]').focus();
  await page.keyboard.press("Shift+F10");
  await page.getByRole("menuitem", { name: "Add pane", exact: true }).click();
  await page.waitForFunction(() => window.canvasStates["terminal-one"].panes.length === 3);
  assert.equal(await page.evaluate(() => window.canvasStates["terminal-two"].panes.length), 0);

  await page.locator('[data-canvas-pane="source"]').focus();
  await page.keyboard.press("Shift+F10");
  await page.getByRole("menuitem", { name: "New terminal", exact: true }).click();
  await page.waitForFunction(
    () =>
      document.querySelector('[data-terminal-shown="true"]')?.dataset.terminal !== "terminal-one",
  );
  const newId = await page.locator('[data-terminal-shown="true"]').getAttribute("data-terminal");
  const opened = await page.evaluate(
    (id) => window.pageCalls.find(({ cmd, args }) => cmd === "pty_open" && args.id === id)?.args,
    newId,
  );
  assert.equal(opened.cwd, "/tmp");
  assert.equal(JSON.parse(opened.meta).branch, "main");
  assert.equal(JSON.parse(opened.meta).folder, undefined);
  assert.equal(JSON.parse(opened.meta).canvas, "terminal-one");
  return { copy: true, copyFailure: true, newTerminal: true, contextMenuAddPane: true };
}

export async function verifyCanvasPagesRestore(page, base = "http://127.0.0.1:18426") {
  await installCanvasNative(page);
  await page.addInitScript(() => {
    if (window.top !== window) return;
    window.canvasStates["terminal-one"].panes = [];
    window.pageBacklog = { text: "https://backlog.example/\r\n", upto: 1 };
    window.pageStanding = [{ id: "terminal-one", doing: "running", said: "pnpm dev" }];
    const invoke = window.__TAURI_INTERNALS__.invoke;
    window.__TAURI_INTERNALS__.invoke = async (cmd, args = {}) => {
      if (cmd === "persistent_get" && args.name === "totex.relaunch")
        return {
          values: {
            "canvas.pages": [
              { sessionId: "terminal-one", url: "https://previous.example/", command: "pnpm dev" },
            ],
          },
        };
      return invoke(cmd, args);
    };
  });
  await page.goto(`${base}/tests/fixtures/pages.html?canvas&onlyterminals&carried`);
  const canvas = page.locator('[data-session-canvas="terminal-one"]');
  const terminal = page.locator('[data-terminal-shown="true"] .xterm-rows');
  await canvas.locator(".canvas-empty").waitFor();
  await terminal.getByText("https://backlog.example/", { exact: true }).waitFor();
  await page.evaluate(() =>
    window.pageEmit("pty:data", {
      id: "terminal-one",
      seq: 1,
      data: "https://plain.example/\r\n\x1b]8;;https://linked.example/\x07Named link\x1b]8;;\x07\r\n",
    }),
  );
  await terminal.getByText("Named link", { exact: true }).waitFor();

  // Allow the previous collector's 250 ms debounce to elapse after xterm parses the output.
  await page.waitForTimeout(350);
  assert.equal(await canvas.innerText(), "");
  assert.deepEqual(await page.evaluate(() => window.canvasStates["terminal-one"].panes), []);
  assert.equal(
    await page.evaluate(async () => "canvas.pages" in (await window.pageSnapshot()).values),
    false,
  );
  await page.waitForFunction(() =>
    window.pageCalls.some(
      ({ cmd, args }) => cmd === "persistent_put" && args.name === "totex.relaunch",
    ),
  );
  assert.equal(
    await page.evaluate(() =>
      window.pageCalls.some(
        ({ cmd, args }) =>
          cmd === "persistent_put" &&
          args.name === "totex.relaunch" &&
          "canvas.pages" in args.value.values,
      ),
    ),
    false,
  );
  return { legacyUrlsIgnored: true, terminalOutputStaysInTerminal: true };
}
