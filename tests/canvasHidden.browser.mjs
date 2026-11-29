import assert from "node:assert/strict";
import { installCanvasNative } from "./fixtures/canvas-native.mjs";

async function setup(page, base) {
  await installCanvasNative(page);
  await page.addInitScript(() => {
    if (window.top !== window) return;
    window.canvasStates["terminal-one"].panes = [
      { id: "source", kind: "file", path: "/tmp/note.txt" },
      {
        id: "live",
        kind: "iframe",
        url: "http://127.0.0.1:18424/live",
        title: "Development preview",
      },
      { id: "blank", kind: "empty" },
    ];
    const invoke = window.__TAURI_INTERNALS__.invoke;
    window.__TAURI_INTERNALS__.invoke = async (cmd, args) => {
      if (cmd === "persistent_get" && args.name === "totex.relaunch")
        return JSON.parse(localStorage.getItem("test.hidden.carried") ?? "null");
      if (cmd === "persistent_put" && args.name === "totex.relaunch") {
        localStorage.setItem("test.hidden.carried", JSON.stringify(args.value));
        return null;
      }
      if (cmd === "plugin:clipboard-manager|write_text" && window.copyRefused)
        throw new Error("Clipboard unavailable");
      return invoke(cmd, args);
    };
  });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`${base}/tests/fixtures/pages.html?canvas&grouped&onlyterminals&carried`);
  await page.locator('[data-layout-pane="source"]').waitFor();
}

async function menu(page, target, action, keyboard = false) {
  if (keyboard) {
    await target.focus();
    await page.keyboard.press("Shift+F10");
  } else await target.click({ button: "right" });
  await page.getByRole("menuitem", { name: action, exact: true }).click();
  await page.getByRole("menu").waitFor({ state: "hidden" });
}

export async function verifyHiddenDrag(page, base = "http://127.0.0.1:18426") {
  await setup(page, base);
  const strip = page.getByRole("group", { name: "Hidden resources", exact: true });
  const map = page.locator(".layout-map");
  const mini = (id) => page.locator(`[data-layout-pane="${id}"]`);
  const hidden = (id) => strip.locator(`[data-hidden-pane="${id}"]`);
  const before = await strip.boundingBox();
  const column = await page.locator("[data-folder-pane]").first().boundingBox();
  assert.equal(before.x, column.x);
  assert.equal(before.width, column.width, "Hidden resources use the folder column's full width");
  assert.equal(await map.locator(".layout-hidden").count(), 0);
  const live = page.frame({ url: "http://127.0.0.1:18424/live" });
  await live.getByRole("button", { name: "Count 0", exact: true }).click();
  const mount = await live.evaluate(() => window.canvasFixtureMount);
  const editor = page.locator('[data-canvas-pane="source"] [role="textbox"]');
  await page.evaluate(() => {
    window.pageWriteRefused = true;
  });
  await editor.fill("Keep this draft while dragging");
  const revision = await page.evaluate(() => window.canvasStates["terminal-one"].revision);
  const drag = async (source, target, x = 0.5, y = 0.5) => {
    await source.hover();
    const from = await source.boundingBox();
    const to = await target.boundingBox();
    await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
    await page.mouse.down();
    await page.mouse.move(to.x + to.width * x, to.y + to.height * y, { steps: 8 });
  };
  await drag(mini("source"), strip);
  assert.equal(await strip.getAttribute("data-over"), "true");
  assert.deepEqual(
    await strip.boundingBox(),
    before,
    "Drop highlight does not change the strip size",
  );
  await page.keyboard.press("Escape");
  await page.mouse.up();
  assert.equal(await hidden("source").count(), 0, "Escape cancels hiding");
  await drag(mini("source"), strip);
  await page.mouse.up();
  await hidden("source").waitFor();
  assert.equal(await editor.textContent(), "Keep this draft while dragging");
  await drag(mini("live"), strip);
  await page.mouse.up();
  await hidden("live").waitFor();
  await drag(mini("blank"), strip);
  await page.mouse.up();
  await hidden("blank").waitFor();
  assert.equal(await page.locator("[data-layout-pane]").count(), 0);

  await drag(hidden("live"), map);
  await page.keyboard.press("Escape");
  await page.mouse.up();
  assert.equal(await hidden("live").count(), 1, "Escape cancels showing");
  await drag(hidden("live"), map);
  await page.mouse.up();
  await mini("live").waitFor();
  assert.equal(await live.evaluate(() => window.canvasFixtureMount), mount);
  assert.equal(await live.getByRole("button", { name: "Count 1", exact: true }).count(), 1);
  assert.equal(await hidden("source").count(), 1, "A completed drag does not click another chip");
  await drag(hidden("source"), page.locator(".layout-bounds"), 0.995);
  await page.locator(".layout-drop-preview").waitFor();
  await page.mouse.up();
  await mini("source").waitFor();
  const liveBox = await page.locator('[data-canvas-pane="live"]').boundingBox();
  const sourceBox = await page.locator('[data-canvas-pane="source"]').boundingBox();
  assert.ok(
    sourceBox.x >= liveBox.x + liveBox.width,
    "A hidden resource can be restored at the chosen edge",
  );
  assert.equal(await editor.textContent(), "Keep this draft while dragging");
  assert.equal(await page.evaluate(() => window.canvasStates["terminal-one"].revision), revision);
  await page.setViewportSize({ width: 1100, height: 900 });
  const narrow = await strip.boundingBox();
  assert.equal(
    narrow.width,
    (await page.locator("[data-folder-pane]").first().boundingBox()).width,
  );

  const trash = page.locator("[data-layout-trash]");
  await drag(hidden("blank"), trash);
  assert.equal(await trash.getAttribute("data-over"), "true");
  await page.keyboard.press("Escape");
  await page.mouse.up();
  assert.equal(await hidden("blank").count(), 1, "Escape cancels deleting a hidden resource");
  await drag(hidden("blank"), trash);
  await page.mouse.up();
  await hidden("blank").waitFor({ state: "detached" });
  assert.equal(
    await page.evaluate(() =>
      window.canvasStates["terminal-one"].panes.some((pane) => pane.id === "blank"),
    ),
    false,
    "A hidden resource drops directly into the trash without being shown first",
  );

  await menu(page, mini("source"), "Hide");
  await drag(hidden("source"), trash);
  assert.equal(await trash.getAttribute("data-over"), "true");
  await page.mouse.up();
  await page.locator(".canvas-error").waitFor();
  assert.equal(await hidden("source").count(), 1, "A failed save keeps the hidden draft");
  assert.equal(await editor.textContent(), "Keep this draft while dragging");
  await page.evaluate(() => {
    window.pageWriteRefused = false;
  });
  await drag(hidden("source"), trash);
  await page.mouse.up();
  await hidden("source").waitFor({ state: "detached" });
  assert.equal(await page.evaluate(() => window.pageFileText), "Keep this draft while dragging");
  assert.equal(
    await page.evaluate(() => window.pageCalls.some(({ cmd }) => cmd === "fs_delete_file")),
    false,
  );
  assert.equal(await live.evaluate(() => window.canvasFixtureMount), mount);
  return {
    fullWidth: true,
    dragHide: true,
    dragShow: true,
    emptyLayout: true,
    edgePlacement: true,
    cancel: true,
    retainedState: true,
    directTrash: true,
    saveProtection: true,
  };
}

export async function verifyHiddenResources(page, base = "http://127.0.0.1:18426") {
  await setup(page, base);
  const strip = page.getByRole("group", { name: "Hidden resources", exact: true });
  assert.equal(await strip.isVisible(), true);
  assert.equal(await strip.getByRole("button").count(), 0);
  const height = (await strip.boundingBox()).height;
  const mini = (id) => page.locator(`[data-layout-pane="${id}"]`);
  const hidden = (id) => strip.locator(`[data-hidden-pane="${id}"]`);
  const pane = (id) =>
    page.locator(`[data-session-canvas="terminal-one"] > [data-canvas-pane="${id}"]`);
  const live = page.frame({ url: "http://127.0.0.1:18424/live" });
  await live.getByRole("button", { name: "Count 0", exact: true }).click();
  const mount = await live.evaluate(() => window.canvasFixtureMount);
  const editor = pane("source").locator('[role="textbox"]');
  await editor.fill("Keep the hidden draft");
  await page.evaluate(() => {
    window.pageWriteRefused = true;
  });
  const revision = await page.evaluate(() => window.canvasStates["terminal-one"].revision);

  await menu(page, mini("source"), "Copy path");
  assert.equal(
    await page.evaluate(
      () =>
        window.pageCalls.findLast(({ cmd }) => cmd === "plugin:clipboard-manager|write_text").args
          .text,
    ),
    "/tmp/note.txt",
  );
  await page.evaluate(() => {
    window.copyRefused = true;
  });
  await menu(page, mini("live"), "Copy URL", true);
  await page.getByRole("alert").filter({ hasText: "Could not copy. Try again." }).waitFor();
  await page.evaluate(() => {
    window.copyRefused = false;
  });
  await menu(page, mini("live"), "Copy URL");
  assert.equal(
    await page.evaluate(
      () =>
        window.pageCalls.findLast(({ cmd }) => cmd === "plugin:clipboard-manager|write_text").args
          .text,
    ),
    "http://127.0.0.1:18424/live",
  );

  await menu(page, mini("source"), "Hide", true);
  await hidden("source").waitFor();
  assert.equal(await pane("source").isVisible(), false);
  assert.equal(await editor.textContent(), "Keep the hidden draft");
  assert.equal(await mini("source").count(), 0);
  assert.equal(await hidden("source").textContent(), "not…");
  assert.equal(await hidden("source").locator("svg").count(), 1);
  await page.waitForFunction(() => document.activeElement?.dataset.hiddenPane === "source");
  await menu(page, mini("live"), "Hide");
  await menu(page, mini("blank"), "Hide");
  assert.equal(await page.locator("[data-layout-pane]").count(), 0);
  assert.equal((await strip.boundingBox()).height, height);
  assert.deepEqual(
    await strip
      .locator("[data-hidden-pane]")
      .evaluateAll((nodes) => nodes.map((node) => node.dataset.hiddenPane)),
    ["source", "live", "blank"],
  );
  assert.equal(await hidden("live").locator('[data-testid="LanguageOutlinedIcon"]').count(), 1);
  assert.equal(await page.evaluate(() => window.canvasStates["terminal-one"].revision), revision);
  assert.equal(await page.evaluate(() => window.canvasStates["terminal-one"].panes.length), 3);

  await page.locator('[data-terminal-shown="true"] .xterm-helper-textarea').focus();
  await page.keyboard.press("Control+Shift+x");
  await page.locator(".canvas-error").waitFor();
  assert.equal(await page.locator(".canvas-tab").count(), 3);
  assert.equal(
    await page.evaluate(() => window.pageCalls.some(({ cmd }) => cmd === "pty_close")),
    false,
  );
  await page.keyboard.press("Control+2");
  await mini("worker-code").waitFor();
  assert.equal(await strip.getByRole("button").count(), 0);
  await page.keyboard.press("Control+1");
  await hidden("live").waitFor();

  await hidden("live").click();
  await mini("live").waitFor();
  assert.equal(await live.evaluate(() => window.canvasFixtureMount), mount);
  assert.equal(await live.getByRole("button", { name: "Count 1", exact: true }).count(), 1);
  await page.waitForFunction(() => document.activeElement?.dataset.layoutPane === "live");
  const visible = await pane("live").boundingBox();
  const canvas = await page.locator('[data-session-canvas="terminal-one"]').boundingBox();
  assert.ok(
    Math.abs(visible.width - canvas.width) < 2 && Math.abs(visible.height - canvas.height) < 2,
    "Hidden panes leave no empty grid cells",
  );
  await page.locator('[data-terminal-shown="true"] .xterm-helper-textarea').focus();
  await page.keyboard.down("Control");
  await page.keyboard.down("Space");
  await page.keyboard.press("ArrowRight");
  assert.equal(
    await page
      .locator('[data-session-canvas="terminal-one"] [data-selected]')
      .getAttribute("data-canvas-pane"),
    "live",
  );
  await page.keyboard.up("Space");
  await page.keyboard.up("Control");

  await menu(page, hidden("source"), "Remove pane");
  assert.equal(await hidden("source").count(), 1);
  assert.equal(await editor.textContent(), "Keep the hidden draft");
  await page.evaluate(() => {
    window.pageWriteRefused = false;
  });
  await menu(page, hidden("source"), "Remove pane", true);
  await hidden("source").waitFor({ state: "detached" });
  assert.equal(await page.evaluate(() => window.pageFileText), "Keep the hidden draft");
  assert.equal(await pane("source").count(), 0);
  assert.equal(
    await page.evaluate(() => window.pageCalls.some(({ cmd }) => cmd === "fs_delete_file")),
    false,
  );
  await menu(page, hidden("blank"), "Show", true);
  await mini("blank").waitFor();
  assert.equal(await strip.getByRole("button").count(), 0);
  assert.equal((await strip.boundingBox()).height, height);
  return {
    contextMenu: true,
    keyboard: true,
    copyPathAndUrl: true,
    copyFailure: true,
    permanentStrip: true,
    retainsDraftAndFrame: true,
    savedBeforeRemove: true,
    terminalIsolation: true,
    reflow: true,
  };
}

export async function verifyHiddenRestore(page, base = "http://127.0.0.1:18426") {
  await setup(page, base);
  await menu(page, page.locator('[data-layout-pane="source"]'), "Hide");
  await page.waitForFunction(() =>
    JSON.parse(localStorage.getItem("test.hidden.carried"))?.values["canvas.hidden"]?.[
      "terminal-one"
    ]?.includes("source"),
  );
  await page.reload();
  await page.locator('[data-hidden-pane="source"]').waitFor();
  assert.equal(await page.locator('[data-canvas-pane="source"]').isVisible(), false);
  await page.evaluate(() => {
    window.canvasStates["terminal-one"].revision++;
    window.canvasStates["terminal-one"].panes = window.canvasStates["terminal-one"].panes.filter(
      (pane) => pane.id !== "source",
    );
  });
  await page.locator('[data-hidden-pane="source"]').waitFor({ state: "detached" });
  await page.evaluate(() => {
    window.canvasStates["terminal-one"].revision++;
    window.canvasStates["terminal-one"].panes.push({
      id: "source",
      kind: "file",
      path: "/tmp/note.txt",
    });
  });
  await page.locator('[data-layout-pane="source"]').waitFor();
  assert.equal(await page.locator('[data-hidden-pane="source"]').count(), 0);
  return { survivesRestart: true, removedIdsCleared: true };
}
