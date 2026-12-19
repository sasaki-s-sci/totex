import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { installCanvasNative } from "./fixtures/canvas-native.mjs";

export async function verifyCanvasPolling(page, base = "http://127.0.0.1:18426") {
  await installCanvasNative(page);
  await page.addInitScript(() => {
    if (window.top !== window) return;
    window.canvasStates["terminal-one"].panes = [
      { id: "note", kind: "file", path: "/tmp/note.txt" },
      { id: "picture", kind: "file", path: "/tmp/logo.png" },
    ];
  });
  await page.goto(`${base}/tests/fixtures/pages.html?canvas&onlyterminals&grouped`);
  const note = page.getByRole("textbox", { name: "note.txt", exact: true });
  await note.waitFor();
  await page.waitForFunction(() =>
    window.pageCalls.some(
      ({ cmd, args }) =>
        cmd === "canvas_read" &&
        args.known?.["terminal-one"] === 1 &&
        args.known["terminal-two"] === 1,
    ),
  );
  await page.waitForFunction(() =>
    window.pageCalls.some(({ cmd, args }) => cmd === "stat_file" && args.path === "/tmp/logo.png"),
  );
  assert.equal(
    await page.evaluate(
      () =>
        window.pageCalls.filter(
          ({ cmd, args }) => cmd === "read_file_data" && args.path === "/tmp/logo.png",
        ).length,
    ),
    1,
    "Opening an unchanged image should transfer its bytes once",
  );
  await page.evaluate(() => {
    window.pageWriteRefused = true;
  });
  await note.fill("unsaved draft");
  await page.evaluate(() => {
    const canvas = window.canvasStates["terminal-one"];
    canvas.revision++;
    canvas.panes = [{ id: "replacement", kind: "code", text: "new content" }];
    const other = window.canvasStates["terminal-two"];
    other.revision++;
    other.panes = [{ id: "independent", kind: "code", text: "other update" }];
  });
  await page.locator(".canvas-error").waitFor();
  assert.equal(await note.innerText(), "unsaved draft");
  // The rejected replacement must block neither polling nor editing another canvas.
  const other = page.locator('[data-canvas-pane="independent"]');
  await other.waitFor({ state: "attached" });
  await page.getByRole("tab").nth(1).click();
  await other.focus();
  await page.keyboard.press("Shift+F10");
  await page.getByRole("menuitem", { name: "Remove pane", exact: true }).click();
  await page.waitForFunction(() => window.canvasStates["terminal-two"].panes.length === 0);
  await page.getByRole("tab").first().click();
  assert.equal(await note.innerText(), "unsaved draft");
  await page.evaluate(() => {
    window.pageWriteRefused = false;
  });
  await page.locator('[data-canvas-pane="replacement"]').waitFor();
  assert.equal(await page.evaluate(() => window.pageFileText), "unsaved draft");
  await page.waitForFunction(() =>
    window.pageCalls.some(
      ({ cmd, args }) => cmd === "canvas_read" && args.known?.["terminal-one"] === 2,
    ),
  );
}

export async function verifyClosedCanvasPoll(page, base = "http://127.0.0.1:18426") {
  await installCanvasNative(page);
  await page.addInitScript(() => {
    if (window.top !== window) return;
    const native = window.__TAURI_INTERNALS__;
    const invoke = native.invoke;
    native.invoke = async (cmd, args = {}) => {
      const result = await invoke(cmd, args);
      if (cmd === "canvas_read" && args.known?.["terminal-two"] === 1 && !window.releasePoll) {
        await new Promise((resolve) => {
          window.releasePoll = resolve;
        });
        return [{ id: "terminal-two", revision: 2, panes: [] }];
      }
      return result;
    };
  });
  await page.goto(`${base}/tests/fixtures/pages.html?canvas&onlyterminals&grouped`);
  await page.waitForFunction(() => !!window.releasePoll);
  await page.locator(".canvas-tab").nth(1).locator(".canvas-tab-close").dispatchEvent("click");
  await page.waitForFunction(() => !window.canvasStates["terminal-two"]);
  await page.locator('[data-session-canvas="terminal-two"]').waitFor({ state: "detached" });
  await page.evaluate(() => window.releasePoll());
  await page.waitForFunction(() => {
    const closed = window.pageCalls.findIndex(({ cmd }) => cmd === "canvas_close");
    return window.pageCalls.slice(closed + 1).some(({ cmd }) => cmd === "canvas_read");
  });
  const snapshot = await page.evaluate(() => window.pageSnapshot());
  assert.equal(snapshot.values["canvas.terminals"]["terminal-two"], undefined);
}

export async function verifyPreviewRecovery(page, base = "http://127.0.0.1:18426") {
  await installCanvasNative(page);
  await page.addInitScript(() => {
    if (window.top !== window) return;
    window.canvasStates["terminal-one"].panes = [
      { id: "picture", kind: "file", path: "/tmp/logo.png" },
    ];
    window.tooLarge = true;
    const native = window.__TAURI_INTERNALS__;
    const invoke = native.invoke;
    native.invoke = async (cmd, args = {}) => {
      const result = await invoke(cmd, args);
      if (
        window.tooLarge &&
        args.path === "/tmp/logo.png" &&
        (cmd === "stat_file" || cmd === "read_file_data")
      )
        return { ...result, data: null, size: 200_000_000, modifiedMs: 1 };
      return result;
    };
  });
  await page.goto(`${base}/tests/fixtures/pages.html?canvas&onlyterminals`);
  await page.waitForFunction(() =>
    window.pageCalls.some(({ cmd, args }) => cmd === "stat_file" && args.path === "/tmp/logo.png"),
  );
  await page.evaluate(() => {
    window.tooLarge = false;
    window.pageEmit("fs:changed", ["/tmp"]);
  });
  await page.waitForFunction(
    () => document.querySelector('[data-canvas-pane="picture"] img')?.naturalWidth > 0,
  );
}

export async function verifyHtmlReload(page, base = "http://127.0.0.1:18426") {
  let version = 1;
  const server = createServer(async (request, response) => {
    const file = new URL(request.url, "http://localhost").searchParams.get("path");
    if (file) {
      response.writeHead(200, { "Content-Type": "text/html", "Cache-Control": "no-store" });
      response.end(await page.evaluate((path) => window.pageFiles[path], file));
      return;
    }
    response.writeHead(200, { "Content-Type": "text/html", "Cache-Control": "max-age=3600" });
    response.end(
      `<h1>Served version ${version}</h1><a href="http://localhost:${server.address().port}/details">Details</a>`,
    );
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    const url = `http://127.0.0.1:${server.address().port}/page?view=compact#content`;
    await installCanvasNative(page);
    // Playwright disables the browser's HTTP cache while routing requests.
    await page.unrouteAll();
    await page.addInitScript({
      content: await readFile(
        new URL("../src-tauri/src/frame_context_menu.js", import.meta.url),
        "utf8",
      ),
    });
    await page.addInitScript((url) => {
      if (window.top !== window) return;
      window.pageHtmlOrigin = new URL(url).origin;
      window.canvasStates["terminal-one"].panes = [
        { id: "served", kind: "iframe", url },
        { id: "file", kind: "file", path: "/tmp/reload.html", view: "preview" },
        { id: "draft", kind: "file", path: "/tmp/note.txt" },
      ];
      window.pageFiles["/tmp/reload.html"] = "<h1>File version 1</h1>";
    }, url);
    await page.goto(`${base}/tests/fixtures/pages.html?canvas&onlyterminals`);
    const pane = (id) => page.locator(`[data-canvas-pane="${id}"]`);
    const reload = async (id) => {
      await pane(id).focus();
      await page.keyboard.press("Shift+F10");
      await page.getByRole("menuitem", { name: "Reload page", exact: true }).click();
    };
    const file = pane("file").frameLocator("iframe");
    const served = pane("served").frameLocator("iframe").frameLocator("iframe");
    await served.getByRole("heading", { name: "Served version 1" }).waitFor();
    await served.getByRole("link", { name: "Details" }).click();
    const destination = `http://localhost:${server.address().port}/details`;
    await served.getByRole("heading", { name: "Served version 1" }).waitFor();
    assert.equal(await served.locator("body").evaluate(() => location.href), destination);
    await file.getByRole("heading", { name: "File version 1" }).waitFor();
    await page.evaluate(() => {
      window.pageWriteRefused = true;
      window.pageFiles["/tmp/reload.html"] = "<h1>File version 2</h1>";
    });
    const draft = pane("draft").getByRole("textbox");
    await draft.fill("Keep my draft");
    await reload("draft");
    await page.locator(".canvas-error").waitFor();
    assert.equal(await draft.innerText(), "Keep my draft");
    await reload("file");
    await file.getByRole("heading", { name: "File version 2" }).waitFor();
    version = 2;
    await reload("served");
    await served.getByRole("heading", { name: "Served version 2" }).waitFor();
    assert.equal(await served.locator("body").evaluate(() => location.href), destination);
    assert.equal(await draft.innerText(), "Keep my draft");
    return { freshFile: true, freshServedPage: true, draftsProtected: true };
  } finally {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
}

export async function verifyCanvasRefresh(page, base = "http://127.0.0.1:18426") {
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await installCanvasNative(page);
  let pictureAvailable = false;
  await page.route("http://127.0.0.1:18424/refresh.png", (route) =>
    pictureAvailable
      ? route.fulfill({
          contentType: "image/png",
          body: Buffer.from(
            "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGOQ8LL+DwACuAGd8psO1AAAAABJRU5ErkJggg==",
            "base64",
          ),
        })
      : route.fulfill({ status: 404, body: "Not ready" }),
  );
  await page.addInitScript(() => {
    if (window.top !== window) return;
    window.canvasStates["terminal-one"].panes = [
      { id: "live", kind: "iframe", url: "http://127.0.0.1:18424/live" },
      { id: "second", kind: "iframe", url: "http://127.0.0.1:18424/live?second" },
      { id: "source", kind: "file", path: "/tmp/note.txt" },
      { id: "picture", kind: "image", src: "http://127.0.0.1:18424/refresh.png" },
    ];
    window.canvasStates["terminal-two"].panes = [
      { id: "other", kind: "iframe", url: "http://127.0.0.1:18424/live?other" },
    ];
  });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`${base}/tests/fixtures/pages.html?canvas&grouped&onlyterminals`);
  const refresh = page.getByRole("menuitem", { name: "Refresh canvas pages", exact: true });
  const menu = () =>
    page
      .locator(".session-canvas:not([hidden])")
      .dispatchEvent("contextmenu", { clientX: 510, clientY: 120 });
  const refreshCanvas = async () => {
    await menu();
    await refresh.click();
  };
  const editor = page.getByRole("textbox", { name: "note.txt", exact: true });
  await editor.waitFor();
  await page.locator('[data-canvas-pane="picture"] [role="alert"]').waitFor();
  const live = (id) =>
    page.locator(`[data-canvas-pane="${id}"]`).frameLocator("iframe").frameLocator("iframe");
  for (const id of ["live", "second"])
    await live(id).getByRole("button", { name: "Count 0", exact: true }).click();
  const urls = ["", "?second", "?other"].map((suffix) => `http://127.0.0.1:18424/live${suffix}`);
  for (const url of urls)
    await page.frame({ url }).waitForFunction(() => window.canvasFixtureMount);
  const mounts = () =>
    Promise.all(urls.map((url) => page.frame({ url }).evaluate(() => window.canvasFixtureMount)));
  const originalMounts = await mounts();
  assert.equal(await page.locator("#folder-sidebar [data-folder-trash]").count(), 0);
  assert.equal(await page.getByRole("button", { name: "Refresh canvas pages" }).count(), 0);

  const layout = () =>
    page.evaluate(() =>
      [
        ...document.querySelectorAll(
          "#folder-sidebar button, .session-canvas:not([hidden]) > [data-canvas-pane]",
        ),
      ].map((element) => element.getBoundingClientRect().toJSON()),
    );
  const grip = page.locator('.session-canvas:not([hidden]) [data-canvas-resize="columns"]').first();
  const initialWidth = (await page.locator('[data-canvas-pane="live"]').boundingBox()).width;
  await grip.focus();
  await page.keyboard.press("ArrowRight");
  await page.waitForFunction(
    (width) =>
      document.querySelector('[data-canvas-pane="live"]').getBoundingClientRect().width > width,
    initialWidth,
  );
  const beforeRefresh = await layout();
  const sizes = await page.evaluate(() => localStorage.getItem("totex.canvas.sizes.terminal-one"));
  const calls = () => page.evaluate(() => window.pageCalls.map(({ cmd }) => cmd));
  const beforeCalls = await calls();
  await page.evaluate(() => {
    window.pageWriteRefused = true;
  });
  await editor.fill("preserve this refresh draft");
  await refreshCanvas();
  await page.locator(".canvas-error").waitFor();
  assert.deepEqual(await mounts(), originalMounts, "A failed save prevents all page reloads");
  assert.equal(await editor.textContent(), "preserve this refresh draft");

  await page.evaluate(() => {
    window.pageWriteRefused = false;
  });
  pictureAvailable = true;
  await refreshCanvas();
  for (const id of ["live", "second"])
    await live(id).getByRole("button", { name: "Count 0", exact: true }).waitFor();
  await editor.waitFor();
  await page.waitForFunction(
    () => document.querySelector('[data-canvas-pane="picture"] img')?.naturalWidth > 0,
  );
  const refreshed = await mounts();
  assert.notEqual(refreshed[0], originalMounts[0]);
  assert.notEqual(refreshed[1], originalMounts[1]);
  assert.equal(refreshed[2], originalMounts[2], "A hidden canvas keeps its pages mounted");
  assert.equal(await editor.textContent(), "preserve this refresh draft");
  assert.equal(await page.evaluate(() => window.pageFileText), "preserve this refresh draft");
  await page.locator(".canvas-error").waitFor({ state: "detached" });
  assert.deepEqual(await layout(), beforeRefresh, "Refreshing keeps page positions and sizes");
  assert.equal(
    await page.evaluate(() => localStorage.getItem("totex.canvas.sizes.terminal-one")),
    sizes,
  );
  const afterCalls = await calls();
  assert.ok(
    afterCalls.filter((cmd) => cmd === "read_file_head").length >
      beforeCalls.filter((cmd) => cmd === "read_file_head").length,
    "Refreshing rereads the file from disk",
  );
  for (const cmd of ["canvas_write", "pty_open", "pty_close", "pty_attach"])
    assert.equal(
      afterCalls.filter((call) => call === cmd).length,
      beforeCalls.filter((call) => call === cmd).length,
    );

  await page.locator('[data-terminal-shown="true"] .xterm-helper-textarea').focus();
  await page.keyboard.press("Control+2");
  await page.locator('[data-session-canvas="terminal-two"]').waitFor({ state: "visible" });
  await live("other").getByRole("button", { name: "Count 0", exact: true }).click();
  await menu();
  await refresh.focus();
  await page.keyboard.press("Enter");
  await live("other").getByRole("button", { name: "Count 0", exact: true }).waitFor();
  const secondRefresh = await mounts();
  assert.deepEqual(secondRefresh.slice(0, 2), refreshed.slice(0, 2));
  assert.notEqual(secondRefresh[2], refreshed[2], "Keyboard refresh follows the active canvas");
  await page.locator('[data-terminal-shown="true"] .xterm-helper-textarea').focus();
  await page.keyboard.press("Control+3");
  await page.locator('[data-session-canvas="terminal-other"]').waitFor({ state: "visible" });
  await menu();
  assert.equal(await refresh.isDisabled(), true);
  await page.keyboard.press("Escape");
  assert.deepEqual(errors, []);
  return {
    activeCanvasOnly: true,
    savesDrafts: true,
    failedSaveRetainsPages: true,
    keyboard: true,
    emptyDisabled: true,
    layoutRetained: true,
    failedImageRetry: true,
  };
}
