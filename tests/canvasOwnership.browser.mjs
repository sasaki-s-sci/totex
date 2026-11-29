import assert from "node:assert/strict";
import { installCanvasNative } from "./fixtures/canvas-native.mjs";

const baseDefault = "http://127.0.0.1:18426";
const canvasSelector = '[data-session-canvas="terminal-one"]';

export async function verifyBlockedPageLinks(page, base = baseDefault) {
  await installCanvasNative(page);
  await page.addInitScript(() => {
    if (window.top !== window) return;
    window.canvasStates["terminal-one"].panes = [{ id: "blank", kind: "empty" }];
    window.pageUrlStatus = { kind: "frame-blocked" };
    const invoke = window.__TAURI_INTERNALS__.invoke;
    window.__TAURI_INTERNALS__.invoke = async (cmd, args) => {
      if (cmd === "persistent_get" && args.name === "totex.relaunch")
        return {
          values: {
            "canvas.pages": [
              {
                sessionId: "terminal-one",
                url: "https://blocked.example/app",
                command: "serve portal",
              },
              {
                sessionId: "terminal-one",
                url: "http://127.0.0.1:18424/live",
                command: "pnpm dev",
              },
            ],
          },
        };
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
  await page.goto(`${base}/tests/fixtures/pages.html?canvas&onlyterminals&carried`);
  const blocked = page.getByRole("button", {
    name: "Open https://blocked.example/app",
    exact: true,
  });
  await blocked.waitFor();
  const before = await page.evaluate(() => window.canvasStates["terminal-one"]);
  await page.evaluate(() => {
    window.holdPageCheck = true;
  });
  await blocked.click();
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
  await blocked.click();
  await page.getByRole("alert").filter({ hasText: "Could not open the link" }).waitFor();
  assert.deepEqual(await page.evaluate(() => window.canvasStates["terminal-one"]), before);
  await page.evaluate(() => {
    window.browserRefused = false;
    window.pageUrlStatus = { kind: "redirect-blocked" };
  });
  await blocked.click();
  await page.waitForFunction(
    () => window.pageCalls.filter(({ cmd }) => cmd === "plugin:opener|open_url").length === 2,
  );
  assert.deepEqual(await page.evaluate(() => window.canvasStates["terminal-one"]), before);

  await page.getByRole("button", { name: "Open http://127.0.0.1:18424/live", exact: true }).click();
  await page.waitForFunction(() =>
    window.canvasStates["terminal-one"].panes.some((pane) => pane.kind === "iframe"),
  );
  assert.equal(
    await page.evaluate(() => window.canvasStates["terminal-one"].panes[0].terminalId),
    "terminal-one",
  );
  const embedded = await page.evaluate(() => window.canvasStates["terminal-one"]);
  await page.evaluate(() => {
    window.dispatchEvent(
      new CustomEvent("totex:open-page", {
        cancelable: true,
        detail: { url: "https://blocked.example/app", sessionId: "terminal-one" },
      }),
    );
  });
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
    const invoke = window.__TAURI_INTERNALS__.invoke;
    window.__TAURI_INTERNALS__.invoke = async (cmd, args) => {
      if (cmd === "persistent_get" && args.name === "totex.relaunch")
        return {
          values: {
            "sessions.active": "terminal-one",
            "canvas.active": "terminal-one",
            "canvas.pages": [
              { sessionId: "terminal-one", url: "http://127.0.0.1:18424/one", command: "pnpm dev" },
              { sessionId: "member", url: "http://127.0.0.1:18424/two", command: "pnpm preview" },
            ],
          },
        };
      return invoke(cmd, args);
    };
  });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`${base}/tests/fixtures/pages.html?canvas&onlyterminals&carried`);
  const pane = (id) => page.locator(`${canvasSelector} > [data-canvas-pane="${id}"]`);
  const mini = (id) => page.locator(`[data-layout-pane="${id}"]`);
  const oneLink = page.getByRole("button", {
    name: "Open http://127.0.0.1:18424/one",
    exact: true,
  });
  const twoLink = page.getByRole("button", {
    name: "Open http://127.0.0.1:18424/two",
    exact: true,
  });
  await twoLink.waitFor();
  const numberOf = (link) =>
    link.evaluate(
      (element) => element.closest("section").querySelector("h2").textContent.match(/\d+/)[0],
    );
  const oneNumber = await numberOf(oneLink);
  const twoNumber = await numberOf(twoLink);
  await page.getByRole("button", { name: `Terminal ${oneNumber}`, exact: true }).click();
  const frame = page.frame({ url: "http://127.0.0.1:18424/live" });
  await frame.getByRole("button", { name: "Count 0", exact: true }).click();
  const mount = await frame.evaluate(() => window.canvasFixtureMount);
  assert.equal(await pane("one").getAttribute("data-terminal-owned"), "true");
  assert.equal(await pane("two").getAttribute("data-terminal-owned"), null);
  assert.equal(await pane("legacy").getAttribute("data-terminal-owned"), null);
  assert.equal(await mini("one").getAttribute("data-terminal-owned"), "true");
  assert.equal(await oneLink.getAttribute("data-terminal-owned"), "true");
  assert.equal(await twoLink.getAttribute("data-terminal-owned"), null);
  const blue = await pane("one").evaluate((element) => getComputedStyle(element).outlineColor);
  assert.equal(await oneLink.evaluate((element) => getComputedStyle(element).borderTopColor), blue);
  const bounds = await page
    .locator(`${canvasSelector} > [data-canvas-pane]`)
    .evaluateAll((elements) => elements.map((element) => element.getBoundingClientRect().toJSON()));
  await page.getByRole("button", { name: `Terminal ${twoNumber}`, exact: true }).click();
  await page.waitForFunction(
    () => document.querySelector('[data-canvas-pane="two"]')?.dataset.terminalOwned === "true",
  );
  assert.equal(await pane("one").getAttribute("data-terminal-owned"), null);
  assert.equal(await mini("two").getAttribute("data-terminal-owned"), "true");
  assert.equal(await mini("one").getAttribute("data-terminal-owned"), null);
  assert.equal(await twoLink.getAttribute("data-terminal-owned"), "true");
  assert.equal(await oneLink.getAttribute("data-terminal-owned"), null);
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

  await mini("two").click({ button: "right" });
  await page.getByRole("menuitem", { name: "Hide", exact: true }).click();
  const hidden = page.locator('[data-hidden-pane="two"]');
  await hidden.waitFor();
  assert.equal(await hidden.getAttribute("data-terminal-owned"), "true");
  assert.equal(await hidden.evaluate((element) => getComputedStyle(element).borderTopColor), blue);
  await hidden.click();
  await mini("two").waitFor();
  await twoLink.click();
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
  await page.evaluate(() =>
    window.dispatchEvent(
      new CustomEvent("totex:open-page", {
        cancelable: true,
        detail: { sessionId: "terminal-one", url: "http://127.0.0.1:18424/one" },
      }),
    ),
  );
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
  await page.getByRole("button", { name: `Terminal ${oneNumber}`, exact: true }).click();
  await page.waitForFunction(
    (id) => document.querySelector(`[data-canvas-pane="${id}"]`)?.dataset.terminalOwned === "true",
    other.id,
  );
  assert.equal(await pane(added.id).getAttribute("data-terminal-owned"), null);
  return {
    insertionOwner: true,
    terminalSwitch: true,
    collectedLinks: true,
    hiddenResources: true,
    neutralLegacy: true,
    stableGeometry: true,
    retainedFrame: true,
  };
}
