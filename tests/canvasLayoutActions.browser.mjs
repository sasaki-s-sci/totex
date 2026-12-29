import assert from "node:assert/strict";
import { installCanvasNative } from "./fixtures/canvas-native.mjs";

const main = '[data-session-canvas="terminal-one"]';
const pane = (page, id) => page.locator(`${main} > [data-canvas-pane="${id}"]`);

async function menu(page, id, action) {
  await pane(page, id).focus();
  await page.keyboard.press("Shift+F10");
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

async function dragPane(page, id, box, x = box.width / 2, y = box.height / 2) {
  const source = await pane(page, id).boundingBox();
  await page.mouse.move(source.x + source.width / 2, source.y + source.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + x, box.y + y, { steps: 5 });
}

function sameBox(actual, expected) {
  for (const key of ["x", "y", "width", "height"]) near(actual[key], expected[key], key);
}

export async function verifyCanvasArrangement(page, base = "http://127.0.0.1:18426") {
  await installCanvasNative(page);
  await page.addInitScript(() => {
    if (window.top !== window) return;
    window.canvasStates["terminal-one"].panes = [
      { id: "live", kind: "iframe", url: "http://127.0.0.1:18424/live" },
      { id: "file", kind: "file", path: "/tmp/note.txt" },
      { id: "code", kind: "code", text: "Lower left" },
      { id: "blank", kind: "empty" },
    ];
    window.pageWriteRefused = true;
  });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`${base}/tests/fixtures/pages.html?canvas&grouped&onlyterminals`);
  const canvas = page.locator(main);
  const preview = canvas.locator(".canvas-drop-preview");
  const box = (id) => pane(page, id).boundingBox();
  const terminal = page.locator('[data-terminal-shown="true"] .xterm-helper-textarea');
  const hold = async () => {
    await page.keyboard.down("Control");
    await page.keyboard.down("Tab");
    await canvas.locator(".canvas-select-cover").first().waitFor();
  };
  await pane(page, "live")
    .frameLocator(".canvas-frame")
    .frameLocator("iframe")
    .getByRole("button", { name: "Count 0", exact: true })
    .click();
  const live = page.frame({ url: "http://127.0.0.1:18424/live" });
  const mount = await live.evaluate(() => window.canvasFixtureMount);
  const editor = pane(page, "file").getByRole("textbox");
  await editor.fill("unsaved draft");
  const grip = canvas.locator('[data-canvas-resize="columns"]').first();
  await grip.focus();
  await page.keyboard.press("Shift+ArrowRight");
  const left = await box("live");
  const right = await box("file");
  const lower = await box("code");
  assert.ok(left.width > right.width);
  await dragPane(page, "blank", lower);
  await page.mouse.up();
  sameBox(await box("code"), lower);
  await terminal.focus();
  await hold();
  await dragPane(page, "live", right);
  await preview.waitFor();
  assert.equal(await preview.textContent(), "");
  sameBox(await preview.boundingBox(), right);
  const moving = await box("live");
  near(
    moving.x + moving.width / 2,
    right.x + right.width / 2,
    "The grabbed point follows the mouse",
  );
  near(moving.width, left.width, "Dragging keeps the starting size");
  sameBox(await box("file"), right);
  await page.mouse.up();
  await preview.waitFor({ state: "detached" });
  sameBox(await box("live"), right);
  sameBox(await box("file"), left);
  sameBox(await box("code"), lower);
  await canvas.locator('[data-canvas-pane="live"][data-selected]:focus').waitFor();
  await page.keyboard.press("ArrowLeft");
  await canvas.locator('[data-canvas-pane="file"][data-selected]:focus').waitFor();

  // Move from another row. The sibling fills the gap and the draft stays mounted.
  await dragPane(page, "code", right, right.width / 2, right.height - 10);
  await canvas.locator('.canvas-drop-preview[data-edge="bottom"]').waitFor();
  assert.equal(await preview.textContent(), "");
  const projected = await preview.boundingBox();
  await page.mouse.up();
  await preview.waitFor({ state: "detached" });
  sameBox(await box("code"), projected);
  sameBox(await box("file"), left);
  const bounds = await canvas.boundingBox();
  near((await box("blank")).width, bounds.width, "The sibling fills the lower row");
  await dragPane(page, "blank", bounds, 5);
  await canvas.locator('.canvas-drop-preview[data-edge="left"]').waitFor();
  const outer = await preview.boundingBox();
  near(outer.height, bounds.height, "The outer edge targets the entire canvas");
  await page.mouse.up();
  await preview.waitFor({ state: "detached" });
  sameBox(await box("blank"), outer);
  await page.keyboard.up("Tab");
  await page.keyboard.up("Control");
  await page.waitForFunction(() => document.activeElement?.matches(".xterm-helper-textarea"));
  assert.equal(await editor.textContent(), "unsaved draft");
  assert.equal(await page.evaluate(() => window.pageFileText), "saved text");
  assert.equal(await live.evaluate(() => window.canvasFixtureMount), mount);
  assert.equal(await live.getByRole("button", { name: "Count 1" }).count(), 1);
  assert.equal(
    await page.evaluate(() => window.pageCalls.some((c) => c.cmd === "canvas_write")),
    false,
  );

  for (const key of ["Tab", "Control", "Escape"]) {
    await hold();
    await dragPane(page, "blank", await box("live"));
    await preview.waitFor();
    if (key === "Escape") await page.keyboard.press(key);
    else await page.keyboard.up(key);
    await preview.waitFor({ state: "detached" });
    await page.mouse.up();
    if (key !== "Tab") await page.keyboard.up("Tab");
    if (key !== "Control") await page.keyboard.up("Control");
    sameBox(await box("blank"), outer);
  }
  await page.reload();
  await pane(page, "blank").waitFor();
  sameBox(await box("blank"), outer);

  await hold();
  await dragPane(page, "blank", await box("live"));
  await preview.waitFor();
  await page.evaluate(() => {
    const canvas = window.canvasStates["terminal-one"];
    canvas.revision++;
    canvas.panes = canvas.panes.filter((pane) => pane.id !== "live");
  });
  await pane(page, "live").waitFor({ state: "detached" });
  await preview.waitFor({ state: "detached" });
  await page.mouse.up();
  await page.keyboard.up("Control");
  await page.keyboard.up("Tab");
  sameBox(await box("blank"), outer);
  assert.equal(await canvas.locator("[data-canvas-pane]").count(), 3);
}

export async function verifyNativeCanvasArrangement(page, base = "http://127.0.0.1:18426") {
  await installCanvasNative(page);
  await page.addInitScript(() => {
    if (window.top !== window) return;
    window.isTauri = true;
    window.views = [];
    window.snapshots = [];
    const invoke = window.__TAURI_INTERNALS__.invoke;
    window.__TAURI_INTERNALS__.invoke = async (cmd, args) => {
      if (cmd === "canvas_webpage") return window.views.push(args);
      if (cmd === "canvas_webpage_snapshot") {
        window.snapshots.push({ token: args.token, bounds: window.views.at(-1)?.page?.bounds });
        if (window.delaySnapshot)
          await new Promise((resolve) => {
            window.finishSnapshot = resolve;
          });
        if (window.failSnapshot) throw new Error("Capture failed");
        const png =
          "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGOQ8LL+DwACuAGd8psO1AAAAABJRU5ErkJggg==";
        return Uint8Array.from(atob(png), (c) => c.charCodeAt(0)).buffer;
      }
      return invoke(cmd, args);
    };
  });
  await page.setViewportSize({ width: 1600, height: 800 });
  await page.goto(`${base}/tests/fixtures/pages.html?canvas&onlyterminals`);
  await page.waitForFunction(() => window.views.at(-1)?.page?.bounds);
  const token = await page.evaluate(() => window.views.at(-1).token);
  const target = await pane(page, "notes").boundingBox();
  const preview = pane(page, "live").locator(".canvas-webpage img[src]");
  await page.keyboard.down("Control");
  await page.keyboard.down("Tab");
  await page.waitForFunction(() => window.views.at(-1)?.page?.bounds === null);
  await preview.waitFor();
  await preview.evaluate((image) => image.decode());
  assert.equal(await preview.evaluate((image) => getComputedStyle(image).paddingRight), "4px");
  assert.equal(await pane(page, "live").innerText(), "");
  await dragPane(page, "live", target);
  sameBox(await preview.boundingBox(), target);
  await page.mouse.up();
  await page.keyboard.up("Tab");
  await page.keyboard.up("Control");
  await page.waitForFunction(() => window.views.at(-1)?.page?.bounds);
  await preview.waitFor({ state: "detached" });
  const captures = await page.evaluate(() => window.snapshots);
  assert.equal(captures.length, 1);
  assert.equal(captures[0].token, token);
  assert.ok(captures[0].bounds);
  const views = await page.evaluate(() => window.views);
  assert.ok(views.every((view) => view.token === token && view.page?.reload === 0));
  sameBox(await pane(page, "live").boundingBox(), target);
  near(views.at(-1).page.bounds.x, target.x + 4, "The native view leaves room for the grip");

  // Releasing the keys before the capture completes must not hide the page again.
  await page.evaluate(() => {
    window.delaySnapshot = true;
  });
  await page.keyboard.down("Control");
  await page.keyboard.down("Tab");
  await page.waitForFunction(() => !!window.finishSnapshot);
  await page.keyboard.up("Tab");
  await page.keyboard.up("Control");
  await page.locator("[data-arranging]").waitFor({ state: "detached" });
  await page.evaluate(() => {
    window.finishSnapshot();
    window.delaySnapshot = false;
    window.failSnapshot = true;
  });
  await page.waitForFunction((count) => window.views.length > count, views.length);
  assert.equal(await preview.count(), 0);
  assert.ok(
    await page.evaluate(
      (count) => window.views.slice(count).every((v) => v.page.bounds),
      views.length,
    ),
  );

  // A failed capture still gives the mouse to the shell without adding a label.
  await page.keyboard.down("Control");
  await page.keyboard.down("Tab");
  await page.waitForFunction(() => window.views.at(-1)?.page?.bounds === null);
  assert.equal(await preview.count(), 0);
  assert.equal(await pane(page, "live").innerText(), "");
  await page.keyboard.up("Tab");
  await page.keyboard.up("Control");
  await page.waitForFunction(() => window.views.at(-1)?.page?.bounds);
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
      const id = this.dataset.canvasPane;
      if (id) {
        animation.pause();
        animation.currentTime = 0;
        window.reflows.push({ id, animation, frames, options });
      }
      return animation;
    };
  });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`${base}/tests/fixtures/pages.html?canvas&grouped&onlyterminals`);
  await pane(page, "live")
    .frameLocator(".canvas-frame")
    .frameLocator("iframe")
    .getByRole("button", { name: "Count 0", exact: true })
    .click();
  const live = page.frame({ url: "http://127.0.0.1:18424/live" });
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
  await page.waitForFunction(() => window.reflows.some((item) => item.id === "live"));
  const motions = await page.evaluate(() =>
    window.reflows.map(({ id, frames, options }) => ({ id, frames, options })),
  );
  assert.equal(motions.length, 1, JSON.stringify({ before, motions }));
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
  await page.waitForFunction(() => window.reflows.some((item) => item.id === "lower-left"));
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
  await menu(page, "lower-right", "Remove pane");
  await pane(page, "lower-right").waitFor({ state: "detached" });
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
