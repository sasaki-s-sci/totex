import assert from "node:assert/strict";
import { installCanvasNative } from "./fixtures/canvas-native.mjs";

const main = '[data-session-canvas="terminal-one"]';
const mini = (page, id) => page.locator(`[data-layout-pane="${id}"]`);
const pane = (page, id) => page.locator(`${main} > [data-canvas-pane="${id}"]`);

async function menu(page, id, action) {
  await mini(page, id).click({ button: "right" });
  await page.getByRole("menuitem", { name: action, exact: true }).click();
  await page.getByRole("menu").waitFor({ state: "hidden" });
}

function near(actual, expected, message) {
  assert.ok(Math.abs(actual - expected) < 2, `${message}: ${actual} ≈ ${expected}`);
}

async function finishMotion(page) {
  await page.evaluate(() => {
    for (const { animation } of window.reflows) {
      if (animation.playState !== "idle") animation.finish();
    }
  });
}

export async function verifyCanvasRemoval(page, base = "http://127.0.0.1:18426") {
  await installCanvasNative(page);
  await page.addInitScript(() => {
    if (window.top !== window) return;
    window.canvasStates["terminal-one"].panes = [
      { id: "live", kind: "iframe", url: "http://127.0.0.1:18424/live" },
      { id: "remove", kind: "code", text: "Upper right" },
      { id: "lower-left", kind: "code", text: "Lower left" },
      { id: "lower-right", kind: "code", text: "Lower right" },
    ];
    window.reflows = [];
    const animate = Element.prototype.animate;
    Element.prototype.animate = function (frames, options) {
      const animation = animate.call(this, frames, options);
      const id = this.dataset.canvasPane ?? this.dataset.layoutPane;
      if (id) {
        animation.pause();
        animation.currentTime = 0;
        window.reflows.push({
          id,
          mini: Boolean(this.dataset.layoutPane),
          animation,
          frames,
          options,
        });
      }
      return animation;
    };
  });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`${base}/tests/fixtures/pages.html?canvas&grouped&onlyterminals`);
  await mini(page, "lower-right").waitFor();
  const live = page.frame({ url: "http://127.0.0.1:18424/live" });
  await live.getByRole("button", { name: "Count 0", exact: true }).click();
  const mount = await live.evaluate(() => window.canvasFixtureMount);
  const grip = page.locator(`${main} [data-canvas-resize="columns"]`).first();
  await grip.focus();
  await page.keyboard.press("Shift+ArrowRight");
  await page.keyboard.press("Shift+ArrowRight");
  const before = Object.fromEntries(
    await Promise.all(
      ["live", "lower-left", "lower-right"].map(async (id) => [
        id,
        await pane(page, id).boundingBox(),
      ]),
    ),
  );
  const bounds = await page.locator(main).boundingBox();
  await menu(page, "remove", "Remove pane");
  await page.waitForFunction(() => window.reflows.some((item) => item.id === "live" && item.mini));
  const motions = await page.evaluate(() =>
    window.reflows.map(({ id, mini, frames, options }) => ({ id, mini, frames, options })),
  );
  assert.equal(motions.filter((item) => !item.mini).length, 1, JSON.stringify({ before, motions }));
  assert.equal(motions[0].id, "live");
  assert.equal(motions[0].options.duration, 300);
  const start = await pane(page, "live").boundingBox();
  near(start.width, before.live.width, "Motion starts at the original width");
  await page.evaluate(() => {
    for (const { animation } of window.reflows) animation.currentTime = 100;
  });
  const during = await pane(page, "live").boundingBox();
  assert.ok(
    during.width > start.width && during.width < bounds.width,
    "The sibling visibly fills the gap",
  );
  await finishMotion(page);
  near((await pane(page, "live").boundingBox()).width, bounds.width, "Sibling fills the upper row");
  for (const id of ["lower-left", "lower-right"]) {
    const after = await pane(page, id).boundingBox();
    for (const key of ["x", "y", "width", "height"])
      near(after[key], before[id][key], `Unrelated ${id} ${key} stays put`);
  }
  assert.equal(await live.evaluate(() => window.canvasFixtureMount), mount);
  assert.equal(await live.getByRole("button", { name: "Count 1", exact: true }).count(), 1);
  assert.ok(
    await page.evaluate(
      () => JSON.parse(localStorage.getItem("totex.canvas.layouts"))["terminal-one"],
    ),
  );

  // Agent removals share the same rule: the sibling group expands, retaining its divider.
  await page.evaluate(() => {
    const canvas = window.canvasStates["terminal-one"];
    canvas.panes = canvas.panes.filter((pane) => pane.id !== "live");
    canvas.revision++;
  });
  await pane(page, "live").waitFor({ state: "detached" });
  await page.waitForFunction(() =>
    window.reflows.some((item) => item.id === "lower-left" && item.mini),
  );
  await finishMotion(page);
  for (const id of ["lower-left", "lower-right"]) {
    const after = await pane(page, id).boundingBox();
    near(after.x, before[id].x, `${id} retains its divider`);
    near(after.width, before[id].width, `${id} retains its width`);
    near(after.y, bounds.y, `${id} fills the group height`);
    near(after.height, bounds.height, `${id} fills the group height`);
  }

  await page.emulateMedia({ reducedMotion: "reduce" });
  const count = await page.evaluate(() => window.reflows.length);
  await mini(page, "lower-right").focus();
  await page.keyboard.press("Delete");
  await mini(page, "lower-right").waitFor({ state: "detached" });
  near(
    (await pane(page, "lower-left").boundingBox()).width,
    bounds.width,
    "Reduced motion applies the same layout immediately",
  );
  assert.equal(await page.evaluate(() => window.reflows.length), count);
  return {
    stableSplits: true,
    resizedTracks: true,
    siblingGroup: true,
    animation: true,
    reducedMotion: true,
    iframeRetained: true,
  };
}

export async function verifyRemovalWithHidden(page, base = "http://127.0.0.1:18426") {
  await installCanvasNative(page);
  await page.addInitScript(() => {
    if (window.top !== window) return;
    window.canvasStates["terminal-one"].panes = ["a", "b", "c", "d"].map((id) => ({
      id,
      kind: "code",
      text: id,
    }));
  });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`${base}/tests/fixtures/pages.html?canvas&grouped&onlyterminals`);
  await mini(page, "b").waitFor();
  await menu(page, "b", "Hide");
  const before = await pane(page, "d").boundingBox();
  await menu(page, "a", "Remove pane");
  const after = await pane(page, "d").boundingBox();
  for (const key of ["x", "y", "width", "height"])
    near(after[key], before[key], `Hidden resources do not retile unrelated ${key}`);
  near((await pane(page, "c").boundingBox()).width, before.width, "Visible sibling fills the row");
  await page.locator('[data-hidden-pane="b"]').click();
  await mini(page, "b").waitFor();
  assert.equal(await page.locator(`${main} > [data-canvas-pane]:not([hidden])`).count(), 3);
  return { hiddenLayout: true, retainedResource: true };
}

export async function verifyLayoutResourceMenu(page, base = "http://127.0.0.1:18426") {
  await installCanvasNative(page);
  await page.addInitScript(() => {
    if (window.top !== window) return;
    window.canvasStates["terminal-one"].panes = [
      { id: "file", kind: "file", path: "/tmp/sub/child.txt" },
      { id: "live", kind: "iframe", url: "http://127.0.0.1:18424/live" },
      { id: "late", kind: "file", path: "/tmp/many/99.txt" },
      { id: "code", kind: "code", text: "No source path" },
    ];
    const invoke = window.__TAURI_INTERNALS__.invoke;
    window.__TAURI_INTERNALS__.invoke = async (cmd, args) => {
      if (cmd === "read_directory" && window.revealRefused) throw new Error("Read refused");
      if (cmd === "read_directory" && args.path === "/tmp/many") {
        return {
          path: args.path,
          name: "many",
          parent: "/tmp",
          distro: null,
          truncated: false,
          entries: Array.from({ length: 100 }, (_, i) => ({
            name: `${i}.txt`,
            path: `/tmp/many/${i}.txt`,
            isDir: false,
            isSymlink: false,
            isHidden: false,
            size: 1,
            modifiedMs: 0,
          })),
        };
      }
      if (cmd === "plugin:opener|open_url" && window.openRefused) throw new Error("Open refused");
      return invoke(cmd, args);
    };
  });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`${base}/tests/fixtures/pages.html?canvas&grouped&onlyterminals`);
  await mini(page, "file").waitFor();
  const before = await mini(page, "file").boundingBox();
  const mainBefore = await pane(page, "file").boundingBox();
  await mini(page, "file").hover();
  await mini(page, "file").focus();
  await page.keyboard.press("Shift+F10");
  const copyRow = page.getByRole("menuitem", { name: "Copy path", exact: true });
  assert.equal(await copyRow.textContent(), "/tmp/sub/child.txt");
  const label = await copyRow.locator("span").first().boundingBox();
  const icon = await copyRow.getByRole("button", { name: "Copy path" }).boundingBox();
  assert.ok(icon.x >= label.x + label.width, "Copy icon sits to the right of the visible path");
  assert.deepEqual(
    await mini(page, "file").boundingBox(),
    before,
    "Miniature highlight does not change layout",
  );
  assert.deepEqual(
    await pane(page, "file").boundingBox(),
    mainBefore,
    "Main pane highlight does not change layout",
  );
  await copyRow.getByRole("button", { name: "Copy path" }).click();
  assert.equal(
    await page.evaluate(
      () =>
        window.pageCalls.findLast(({ cmd }) => cmd === "plugin:clipboard-manager|write_text").args
          .text,
    ),
    "/tmp/sub/child.txt",
  );

  await menu(page, "live", "Open");
  assert.equal(
    await page.evaluate(
      () => window.pageCalls.findLast(({ cmd }) => cmd === "plugin:opener|open_url").args.url,
    ),
    "http://127.0.0.1:18424/live",
  );
  await menu(page, "file", "Open");
  const row = page.locator('[data-pick-row="/tmp/sub/child.txt"]');
  await row.waitFor();
  await page.waitForFunction(
    () => document.activeElement?.dataset.pickRow === "/tmp/sub/child.txt",
  );
  assert.equal(await row.getAttribute("aria-pressed"), "true");
  const folders = await page.locator("[data-folder-pane]").count();
  await menu(page, "file", "Open");
  await page.waitForFunction(
    () => document.activeElement?.dataset.pickRow === "/tmp/sub/child.txt",
  );
  assert.equal(
    await page.locator("[data-folder-pane]").count(),
    folders,
    "Existing folder pane is reused",
  );
  await menu(page, "late", "Open");
  await page.waitForFunction(() => document.activeElement?.dataset.pickRow === "/tmp/many/99.txt");
  assert.equal(
    await page.locator('[data-pick-row="/tmp/many/99.txt"]').getAttribute("aria-pressed"),
    "true",
  );
  assert.equal(
    await page.evaluate(() => window.pageCalls.some(({ cmd }) => cmd === "canvas_write")),
    false,
    "Open reveals a file without creating a canvas pane",
  );

  await page.evaluate(() => {
    window.revealRefused = true;
  });
  await menu(page, "file", "Open");
  await page.getByRole("alert").filter({ hasText: "Could not open" }).waitFor();
  await page.evaluate(() => {
    window.revealRefused = false;
  });
  await menu(page, "file", "Open");
  await page.waitForFunction(
    () => document.activeElement?.dataset.pickRow === "/tmp/sub/child.txt",
  );
  await page.evaluate(() => {
    window.openRefused = true;
  });
  await menu(page, "live", "Open");
  await page.getByRole("alert").filter({ hasText: "Could not open" }).waitFor();
  await page.evaluate(() => {
    window.openRefused = false;
  });
  await menu(page, "live", "Hide");
  await page.locator('[data-hidden-pane="live"]').click({ button: "right" });
  assert.equal(
    await page.getByRole("menuitem", { name: "Copy URL", exact: true }).textContent(),
    "http://127.0.0.1:18424/live",
  );
  await page.getByRole("menuitem", { name: "Open", exact: true }).click();
  await mini(page, "code").click({ button: "right" });
  assert.equal(await page.getByRole("menuitem", { name: "Open", exact: true }).count(), 0);
  assert.equal(await page.getByRole("menuitem", { name: /Copy/ }).count(), 0);
  await page.keyboard.press("Escape");
  return {
    visiblePath: true,
    copyIcon: true,
    externalBrowser: true,
    folderSelection: true,
    pagination: true,
    stableHighlight: true,
    openFailure: true,
    hiddenMenu: true,
  };
}
