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
    window.isTauri = true;
    window.views = [];
    const invoke = window.__TAURI_INTERNALS__.invoke;
    window.__TAURI_INTERNALS__.invoke = async (cmd, args) => {
      if (cmd === "canvas_webpage") {
        window.views.push(args);
        return;
      }
      return invoke(cmd, args);
    };
  });
  await page.goto(`${base}/tests/fixtures/pages.html?canvas&onlyterminals`);
  await page.locator('[data-canvas-pane="blank"]').waitFor();
  const url = "https://blocked.example/app";
  await openTerminalUrl(page, "terminal-one", url);
  await page.waitForFunction(() => window.views.at(-1)?.page?.bounds);
  const view = await page.evaluate(() => window.views.at(-1));
  assert.equal(view.page.url, url);
  assert.equal(view.page.zoom, 1);
  assert.equal(view.page.reload, 0);
  const pane = await page.evaluate(() => window.canvasStates["terminal-one"].panes[0]);
  assert.equal(pane.terminalId, "terminal-one");
  assert.equal(pane.kind, "webpage");
  assert.equal(await page.locator("[data-canvas-pane] iframe").count(), 0);
  const host = page.locator(".canvas-webpage");
  const { x, y, width, height } = await host.boundingBox();
  for (const [key, value] of Object.entries({ x, y, width, height })) {
    assert.ok(Math.abs(view.page.bounds[key] - value) <= 1, key);
  }

  const send = (action) =>
    page.evaluate(({ token, action }) => window.pageEmit(`canvas:webpage:${token}`, action), {
      token: view.token,
      action,
    });
  await send("larger");
  await page.waitForFunction(() => window.views.at(-1)?.page?.zoom === 1.25);
  assert.deepEqual(await host.boundingBox(), { x, y, width, height });
  await send("menu");
  await page.waitForFunction(() => window.views.at(-1)?.page?.bounds === null);
  await page.getByRole("menuitem", { name: "Reload page", exact: true }).click();
  await page.waitForFunction(() => {
    const latest = window.views.at(-1).page;
    return latest?.bounds && latest.reload === 1;
  });
  await page.setViewportSize({ width: 1200, height: 720 });
  await page.waitForFunction(
    (width) => window.views.at(-1).page.bounds.width !== width,
    view.page.bounds.width,
  );
  await send("menu");
  await page.getByRole("menuitem", { name: "Expand", exact: true }).click();
  await page.waitForFunction(() => window.views.at(-1).page.bounds?.width > 1000);
  await page.keyboard.press("Escape");
  await page.waitForFunction(() => window.views.at(-1).page.bounds?.width < 1000);
  await send("menu");
  await page.getByRole("menuitem", { name: "Remove pane", exact: true }).click();
  await page.waitForFunction(() => window.views.at(-1)?.page === null);
  assert.ok(
    await page.evaluate((token) => window.views.every((view) => view.token === token), view.token),
  );
  assert.equal(
    await page.evaluate(() =>
      window.pageCalls.some(
        ({ cmd }) => cmd === "canvas_page_status" || cmd === "plugin:opener|open_url",
      ),
    ),
    false,
    "Remote pages open directly without an anonymous preflight or external browser",
  );
  return { desktop: true, reload: true, zoom: true, expand: true, close: true };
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
