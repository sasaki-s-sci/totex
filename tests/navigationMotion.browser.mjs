import assert from "node:assert/strict";
import { installCanvasNative } from "./fixtures/canvas-native.mjs";

export async function verifyNavigationMotion(page, base = "http://127.0.0.1:18426") {
  await installCanvasNative(page);
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.goto(`${base}/tests/fixtures/pages.html?canvas&grouped&onlyterminals`);
  await page.locator(".canvas-tab").first().getByRole("button", { name: "New terminal" }).click();
  await page.locator('[data-terminal-shown="true"] .xterm-helper-textarea').focus();
  const settle = () =>
    page.evaluate(
      () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))),
    );
  await settle();
  await page.evaluate(() => {
    window.switches = [];
    const animate = Element.prototype.animate;
    Element.prototype.animate = function (...args) {
      const motion = animate.apply(this, args);
      if (this.matches("[data-session-canvas], [data-terminal]")) {
        // Hold the first frame so the next key always interrupts a transition.
        motion.pause();
        window.switches.push({ target: this, motion });
      }
      return motion;
    };
  });
  const move = async (key) => {
    const start = await page.evaluate(() => window.switches.length);
    await page.keyboard.press(`Control+${key}`);
    await settle();
    return page.evaluate(
      (start) =>
        window.switches.slice(start).map(({ target, motion }) => {
          const first = motion.effect.getKeyframes()[0];
          const [x, y = 0] = first.translate.split(" ").map(Number.parseFloat);
          return [
            target.hasAttribute("data-session-canvas") ? "canvas" : "terminal",
            Math.sign(x),
            Math.sign(y),
          ];
        }),
      start,
    );
  };
  assert.deepEqual(await move("ArrowDown"), [["terminal", 0, 1]]);
  assert.deepEqual(await move("ArrowUp"), [["terminal", 0, -1]]);
  assert.deepEqual(await move("ArrowRight"), [
    ["canvas", 1, 0],
    ["terminal", 1, 0],
  ]);
  assert.deepEqual(await move("ArrowLeft"), [
    ["canvas", -1, 0],
    ["terminal", -1, 0],
  ]);

  const visibleAtCommit = await page.evaluate(
    () =>
      new Promise((resolve) => {
        const incoming = document.querySelector('[data-session-canvas="terminal-two"]');
        const width = incoming.clientWidth;
        requestAnimationFrame(() => {
          document.querySelectorAll('.canvas-tab [role="tab"]')[1].click();
          queueMicrotask(() => {
            resolve({
              keptSize: width > 0 && width === incoming.clientWidth,
              animating: !incoming.hidden && incoming.getAnimations().length > 0,
            });
          });
        });
      }),
  );
  assert.deepEqual(visibleAtCommit, { keptSize: true, animating: true });
  await page.getByRole("tab").first().click();
  await settle();
  await page.emulateMedia({ reducedMotion: "reduce" });
  assert.deepEqual(await move("ArrowRight"), []);
  assert.equal(
    await page.locator(".session-canvas:not([hidden])").getAttribute("data-session-canvas"),
    "terminal-two",
  );
  assert.equal(
    await page.evaluate(() => document.activeElement?.closest("[data-terminal]")?.dataset.terminal),
    "terminal-two",
  );
  assert.equal(
    await page.evaluate(() => window.switches.every(({ motion }) => motion.playState === "idle")),
    true,
  );
}
