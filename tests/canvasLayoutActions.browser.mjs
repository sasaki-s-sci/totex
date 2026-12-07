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
