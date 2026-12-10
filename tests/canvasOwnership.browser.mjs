import assert from "node:assert/strict";
import { installCanvasNative } from "./fixtures/canvas-native.mjs";

const baseDefault = "http://127.0.0.1:18426";
const canvasSelector = '[data-session-canvas="terminal-one"]';

function openTerminalUrl(page, sessionId, url) {
  return page.evaluate(
    (detail) =>
      window.dispatchEvent(new CustomEvent("totex:open-page", { cancelable: true, detail })),
    { sessionId, url },
  );
}

export async function verifyBlockedPageLinks(page, base = baseDefault) {
  await installCanvasNative(page);
  await page.addInitScript(() => {
    if (window.top !== window) return;
    window.canvasStates["terminal-one"].panes = [{ id: "blank", kind: "empty" }];
    window.pageUrlStatus = { kind: "frame-blocked" };
    const invoke = window.__TAURI_INTERNALS__.invoke;
    window.__TAURI_INTERNALS__.invoke = async (cmd, args) => {
      if (cmd === "canvas_page_status") {
        if (window.holdPageCheck)
          return new Promise((resolve) => {
            window.releasePageCheck = resolve;
          });
        if (args.url.startsWith("https://blocked.example")) return window.pageUrlStatus;
      }
      if (cmd === "plugin:opener|open_url" && window.browserRefused)
        throw new Error("Browser unavailable");
      return invoke(cmd, args);
    };
  });
  await page.goto(`${base}/tests/fixtures/pages.html?canvas&onlyterminals`);
  const blank = page.locator('[data-canvas-pane="blank"]');
  await blank.waitFor();
  const blocked = () => openTerminalUrl(page, "terminal-one", "https://blocked.example/app");
  const before = await page.evaluate(() => window.canvasStates["terminal-one"]);
  await page.evaluate(() => {
    window.holdPageCheck = true;
  });
  await blocked();
  await page.waitForFunction(() => typeof window.releasePageCheck === "function");
  assert.deepEqual(
    await page.evaluate(() => window.canvasStates["terminal-one"]),
    before,
    "No page is created before the check completes",
  );
  await page.evaluate(() => {
    window.holdPageCheck = false;
    window.releasePageCheck({ kind: "frame-blocked" });
  });
  await page.waitForFunction(() =>
    window.pageCalls.some(({ cmd }) => cmd === "plugin:opener|open_url"),
  );
  assert.deepEqual(
    await page.evaluate(() => window.canvasStates["terminal-one"]),
    before,
    "Blocked URLs leave the canvas untouched",
  );
  assert.equal(await page.locator(".canvas-frame").count(), 0);

  await page.evaluate(() => {
    window.browserRefused = true;
  });
  await blocked();
  await page.getByRole("alert").filter({ hasText: "Could not open the link" }).waitFor();
  assert.deepEqual(await page.evaluate(() => window.canvasStates["terminal-one"]), before);
  await page.evaluate(() => {
    window.browserRefused = false;
    window.pageUrlStatus = { kind: "redirect-blocked" };
  });
  await blocked();
  await page.waitForFunction(
    () => window.pageCalls.filter(({ cmd }) => cmd === "plugin:opener|open_url").length === 2,
  );
  assert.deepEqual(await page.evaluate(() => window.canvasStates["terminal-one"]), before);

  await blank.click({ button: "right" });
  await page.getByRole("menuitem", { name: "Open URL…", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Open URL", exact: true });
  await dialog.getByRole("textbox", { name: "URL" }).fill("http://127.0.0.1:18424/live");
  await dialog.getByRole("button", { name: "Open", exact: true }).click();
  await page.waitForFunction(() =>
    window.canvasStates["terminal-one"].panes.some((pane) => pane.kind === "iframe"),
  );
  assert.equal(
    await page.evaluate(() => window.canvasStates["terminal-one"].panes[0].terminalId),
    "terminal-one",
  );
  const embedded = await page.evaluate(() => window.canvasStates["terminal-one"]);
  await blocked();
  await page.waitForFunction(
    () => window.pageCalls.filter(({ cmd }) => cmd === "plugin:opener|open_url").length === 3,
  );
  assert.deepEqual(
    await page.evaluate(() => window.canvasStates["terminal-one"]),
    embedded,
    "Terminal links use the same preflight",
  );
  return {
    checksBeforeInsertion: true,
    blockedBrowser: true,
    redirectBrowser: true,
    failedBrowserLeavesCanvas: true,
    embeddablePage: true,
    terminalLinks: true,
  };
}

export async function verifyCanvasOwnership(page, base = baseDefault) {
  await installCanvasNative(page);
  await page.addInitScript(() => {
    if (window.top !== window) return;
    void window.__TAURI_INTERNALS__.invoke("pty_open", {
      id: "member",
      cwd: "/tmp",
      rows: 24,
      cols: 80,
      meta: JSON.stringify({ canvas: "terminal-one", branch: "worker" }),
    });
    window.canvasStates["terminal-one"].panes = [
      { id: "one", kind: "iframe", url: "http://127.0.0.1:18424/live", terminalId: "terminal-one" },
      { id: "two", kind: "code", text: "Member evidence", terminalId: "member" },
      { id: "legacy", kind: "markdown", text: "# Existing evidence" },
      { id: "blank", kind: "empty" },
    ];
    delete window.canvasStates["terminal-two"];
  });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`${base}/tests/fixtures/pages.html?canvas&onlyterminals`);
  const pane = (id) => page.locator(`${canvasSelector} > [data-canvas-pane="${id}"]`);
  await page.getByRole("button", { name: "Terminal 2", exact: true }).waitFor();
  const sessions = await page.evaluate(
    async () => (await window.pageSnapshot()).values["sessions.list"],
  );
  const pick = (id) =>
    page
      .getByRole("button", {
        name: `Terminal ${sessions.findIndex((session) => session.id === id) + 1}`,
        exact: true,
      })
      .click();
  await pick("terminal-one");
  await pane("one")
    .frameLocator(".canvas-frame")
    .frameLocator("iframe")
    .getByRole("button", { name: "Count 0", exact: true })
    .click();
  const frame = page.frame({ url: "http://127.0.0.1:18424/live" });
  const mount = await frame.evaluate(() => window.canvasFixtureMount);
  assert.equal(await pane("one").getAttribute("data-terminal-owned"), "true");
  assert.equal(await pane("two").getAttribute("data-terminal-owned"), null);
  assert.equal(await pane("legacy").getAttribute("data-terminal-owned"), null);
  const marker = (id) =>
    pane(id).evaluate((element) => getComputedStyle(element, "::before").content);
  assert.equal(await marker("one"), "none", "The idle canvas leaves pane content unmarked");
  await pane("one").focus();
  await page.keyboard.down("Control");
  await page.keyboard.down("Tab");
  await page.locator(`${canvasSelector}[data-selecting]`).waitFor();
  assert.equal(await marker("one"), '""');
  assert.equal(await marker("two"), "none");
  await page.keyboard.up("Tab");
  await page.keyboard.up("Control");
  await page.locator(`${canvasSelector}[data-selecting]`).waitFor({ state: "detached" });
  assert.equal(await marker("one"), "none", "Releasing the shortcut clears the ownership mark");
  const bounds = await page
    .locator(`${canvasSelector} > [data-canvas-pane]`)
    .evaluateAll((elements) => elements.map((element) => element.getBoundingClientRect().toJSON()));
  await pick("member");
  await page.waitForFunction(
    () => document.querySelector('[data-canvas-pane="two"]')?.dataset.terminalOwned === "true",
  );
  assert.equal(await pane("one").getAttribute("data-terminal-owned"), null);
  assert.equal(await marker("two"), "none", "Switching terminals keeps the idle canvas unmarked");
  assert.deepEqual(
    await page
      .locator(`${canvasSelector} > [data-canvas-pane]`)
      .evaluateAll((elements) =>
        elements.map((element) => element.getBoundingClientRect().toJSON()),
      ),
    bounds,
    "Ownership highlights never resize the layout",
  );
  assert.equal(await frame.evaluate(() => window.canvasFixtureMount), mount);
  assert.equal(await frame.getByRole("button", { name: "Count 1", exact: true }).count(), 1);

  await openTerminalUrl(page, "member", "http://127.0.0.1:18424/two");
  await page.waitForFunction(() =>
    window.canvasStates["terminal-one"].panes.some(
      (pane) => pane.url === "http://127.0.0.1:18424/two",
    ),
  );
  const added = await page.evaluate(() =>
    window.canvasStates["terminal-one"].panes.find(
      (pane) => pane.url === "http://127.0.0.1:18424/two",
    ),
  );
  assert.equal(
    added.terminalId,
    "member",
    "A URL keeps the emitting terminal as its insertion owner",
  );
  assert.equal(await pane(added.id).getAttribute("data-terminal-owned"), "true");
  await openTerminalUrl(page, "terminal-one", "http://127.0.0.1:18424/one");
  await page.waitForFunction(() =>
    window.canvasStates["terminal-one"].panes.some(
      (pane) => pane.url === "http://127.0.0.1:18424/one",
    ),
  );
  const other = await page.evaluate(() =>
    window.canvasStates["terminal-one"].panes.find(
      (pane) => pane.url === "http://127.0.0.1:18424/one",
    ),
  );
  assert.equal(other.terminalId, "terminal-one");
  assert.equal(await pane(other.id).getAttribute("data-terminal-owned"), null);
  await pick("terminal-one");
  await page.waitForFunction(
    (id) => document.querySelector(`[data-canvas-pane="${id}"]`)?.dataset.terminalOwned === "true",
    other.id,
  );
  assert.equal(await pane(added.id).getAttribute("data-terminal-owned"), null);
  return {
    insertionOwner: true,
    terminalSwitch: true,
    neutralLegacy: true,
    stableGeometry: true,
    retainedFrame: true,
  };
}
