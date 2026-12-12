import assert from "node:assert/strict";
import pkg from "../package.json" with { type: "json" };
import { installCanvasNative } from "./fixtures/canvas-native.mjs";

async function verifyTabGeometry(page, front) {
  const strip = front.getByRole("tablist");
  const tabs = strip.getByRole("tab");
  const first = tabs.nth(0);
  const second = tabs.nth(1);
  const one = strip.getByRole("button", { name: "Terminal 1", exact: true });
  const two = strip.getByRole("button", { name: "Terminal 2", exact: true });
  const measurements = () =>
    strip.locator('[role="tab"], button[aria-pressed]').evaluateAll((buttons) =>
      buttons.map((button) => {
        const label = document.createRange();
        label.selectNodeContents(button);
        const style = getComputedStyle(button);
        return {
          button: button.getBoundingClientRect().toJSON(),
          text: label.getBoundingClientRect().toJSON(),
          font: [
            style.fontFamily,
            style.fontSize,
            style.fontWeight,
            style.fontStretch,
            style.lineHeight,
            style.letterSpacing,
          ],
        };
      }),
    );
  const initial = await measurements();
  assert.equal(await first.getAttribute("aria-selected"), "true");
  for (const [button, state] of [
    [second, "aria-selected"],
    [first, "aria-selected"],
    [two, "aria-pressed"],
    [one, "aria-pressed"],
  ]) {
    assert.equal(await button.getAttribute(state), "false");
    await button.click();
    assert.equal(await button.getAttribute(state), "true");
    assert.deepEqual(await measurements(), initial, "Selection preserves button and text geometry");
  }
  await first.focus();
  await page.keyboard.press("Tab");
  assert.ok(await one.evaluate((button) => button.matches(":focus-visible")));
  assert.deepEqual(
    await measurements(),
    initial,
    "Keyboard focus preserves button and text geometry",
  );
  await page.mouse.move(0, page.viewportSize().height - 1);
}

/** Exercise the production shell as well as the embedded frontend. */
export async function verifyWorkspaceAppearance(page, base = "http://127.0.0.1:18422") {
  await installCanvasNative(page);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.emulateMedia({ colorScheme: "light" });
  await page.goto(`${base}/?grouped`);
  const shell = page.locator('iframe[title="totex"]');
  const front = page.frameLocator('iframe[title="totex"]');
  const terminal = front.locator('#cli-sidebar [data-terminal-shown="true"] .xterm');
  const notes = front.locator('.session-canvas:not([hidden]) [data-canvas-pane="notes"]');
  const preview = front.frameLocator('[data-canvas-pane="live"] iframe').frameLocator("iframe");
  const toggle = front.locator('[aria-controls="settings-panel"]');
  const panel = front.locator("#settings-panel");
  const select = async (label, option) => {
    await panel.getByRole("combobox", { name: label, exact: true }).click();
    await front.getByRole("option", { name: option, exact: true }).click();
  };
  await notes.waitFor();
  await terminal.getByText("Retained terminal", { exact: false }).first().waitFor();
  const mounted = await terminal.elementHandle();
  await preview.getByRole("heading", { name: "Development preview" }).waitFor();
  const frameId = await preview.locator("body").evaluate(() => window.canvasFixtureMount);
  assert.ok(frameId);
  const root = front.locator("#root");
  const tab = front.locator(".canvas-tab[data-active]");
  const backdrop = () => root.evaluate((e) => getComputedStyle(e, "::before").backgroundImage);
  assert.equal(await backdrop(), "none");
  assert.equal(await tab.evaluate((e) => getComputedStyle(e).backgroundImage), "none");
  const title = tab.getByRole("tab", { selected: true });
  await notes.locator(".markdown p").first().waitFor();
  assert.ok(
    await title.evaluate(async () => (await document.fonts.load('13px "Archivo Variable"')).length),
  );
  const type = (node) =>
    node.evaluate((e) => {
      const style = getComputedStyle(e);
      return { family: style.fontFamily, width: parseFloat(style.fontStretch) };
    });
  const label = await type(title);
  const prose = await type(notes.locator(".markdown p").first());
  assert.match(label.family, /Archivo Variable/);
  assert.equal(label.family, prose.family);
  assert.ok(label.width < prose.width, "Navigation uses a narrower cut of the document face");
  const controls = [
    toggle,
    title,
    front.locator("#cli-sidebar .page__header > .page__tool:visible").first(),
    front.locator(".window-controls button").first(),
  ];
  const centers = await Promise.all(
    controls.map(async (control) => {
      const box = await control.boundingBox();
      return box.y + box.height / 2;
    }),
  );
  assert.ok(
    Math.max(...centers) - Math.min(...centers) < 1,
    "All title bar controls share a center line",
  );
  assert.equal((await front.locator(".canvas-header").boundingBox()).height, 28);
  assert.equal((await toggle.boundingBox()).height, 24);
  await verifyTabGeometry(page, front);

  // Sample the composited shell, including the xterm rows and every iframe background.
  const pixels = async () => {
    const [left, doc, term, drag, active] = await Promise.all(
      [
        front.locator("#folder-sidebar"),
        notes,
        terminal,
        front.locator(".canvas-header-space"),
        tab,
      ].map((e) => e.boundingBox()),
    );
    const bottom = Math.floor(Math.min(doc.y + doc.height, term.y + term.height) - 22);
    const middle = (box) => Math.floor(box.x + box.width / 2);
    const atHeader = Math.floor(drag.y + drag.height / 2);
    const points = [
      [middle(left), bottom],
      [middle(doc), bottom],
      [middle(term), bottom],
      [middle(left), atHeader],
      [middle(drag), atHeader],
      [middle(term), atHeader],
      [Math.floor(active.x + 4), Math.floor(active.y + 4)],
      [middle(drag), Math.floor(drag.y + drag.height - 1)],
      [Math.floor(left.x + left.width - 1), bottom],
    ];
    const png = await page.screenshot({ omitBackground: true, scale: "css" });
    return page.evaluate(
      async ({ png, points }) => {
        const image = new Image();
        image.src = `data:image/png;base64,${png}`;
        await image.decode();
        const canvas = document.createElement("canvas");
        canvas.width = image.width;
        canvas.height = image.height;
        const ctx = canvas.getContext("2d");
        ctx.drawImage(image, 0, 0);
        const rgba = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
        let min = 255;
        let max = 0;
        for (let i = 3; i < rgba.length; i += 4) {
          min = Math.min(min, rgba[i]);
          max = Math.max(max, rgba[i]);
        }
        return {
          samples: points.map(([x, y]) => [...ctx.getImageData(x, y, 1, 1).data]),
          min,
          max,
        };
      },
      { png: png.toString("base64"), points },
    );
  };
  const alpha = async () => (await pixels()).samples.map((rgba) => rgba[3]);
  const sameGround = async () => {
    const { samples } = await pixels();
    for (const pixel of samples) {
      assert.ok(
        pixel.every((channel, i) => Math.abs(channel - samples[0][i]) <= 2),
        JSON.stringify(samples),
      );
    }
  };
  await sameGround();
  assert.ok((await alpha()).every((a) => a === 255));
  const material = async (preset, blur) => {
    await toggle.click();
    await select("Effects", preset);
    await toggle.click();
    assert.equal(await root.evaluate((e) => getComputedStyle(e, "::before").backdropFilter), blur);
    await sameGround();
    return alpha();
  };

  await toggle.click();
  const style = panel.getByRole("combobox", { name: "Style", exact: true });
  await style.click();
  const sharp = front.getByRole("option", { name: "Sharp", exact: true });
  assert.ok(await sharp.locator("svg").isVisible());
  await sharp.click();
  assert.ok(await style.locator("svg").isVisible());
  await select("Style", "Default");
  await select("Theme", "Dark");
  await toggle.click();
  assert.equal(await shell.evaluate((e) => e.style.colorScheme), "dark");
  const surfaceFilter = (surface) => surface.evaluate((e) => getComputedStyle(e).backdropFilter);
  const headerFinish = () =>
    front
      .locator(
        "#folder-sidebar > .sidebar-band, .canvas-header, .canvas-tab[data-active], #cli-sidebar .page__header:visible",
      )
      .evaluateAll((elements) =>
        elements.map((element) => {
          const style = getComputedStyle(element);
          return [
            style.backgroundColor,
            style.backgroundImage,
            style.boxShadow,
            style.borderRadius,
            style.backdropFilter,
          ];
        }),
      );
  const plainHeader = await headerFinish();
  await toggle.click();
  await select("Effects", "Liquid Glass");
  await panel.getByRole("combobox", { name: "Effects", exact: true }).click();
  const options = front.getByRole("listbox", { name: "Effects" });
  for (const surface of [panel, options]) {
    assert.match(await surfaceFilter(surface), /#totex-liquid-glass-lens/);
  }
  assert.equal(await surfaceFilter(terminal), "none");
  assert.equal(await surfaceFilter(notes), "none");
  await page.keyboard.press("Escape");
  await toggle.click();
  assert.deepEqual(await headerFinish(), plainHeader);
  await sameGround();
  const liquid = await pixels();
  assert.ok(
    liquid.samples.every((rgba) => Math.abs(rgba[3] - 0.6 * 255) <= 2),
    JSON.stringify(liquid),
  );
  assert.equal(liquid.max, 255, "Workspace content stays fully opaque");
  const glass = await material("Glass", "blur(16px)");
  assert.equal(await surfaceFilter(tab), "none");
  assert.ok(
    glass.every((a) => a >= 200 && a < 235),
    String(glass),
  );
  const mica = await material("Mica", "blur(12px)");
  assert.ok(
    mica.every((a, i) => a > glass[i] && a < 242),
    String(mica),
  );

  await page.emulateMedia({ colorScheme: "dark" });
  await toggle.click();
  await select("Colors", "Classic");
  await select("Theme", "Light");
  await toggle.click();
  assert.equal(await backdrop(), "none");
  await sameGround();
  assert.ok((await alpha()).every((a) => a < 242));

  await toggle.click();
  await select("Effects", "Transparent");
  await panel.getByRole("combobox", { name: "Colors", exact: true }).click();
  await front.getByRole("listbox").waitFor();
  const halfOpacity = async () => {
    const { min, max } = await pixels();
    assert.ok(min >= 127 && max <= 128, `Rendered alpha ranged from ${min} to ${max}`);
  };
  await halfOpacity();
  await page.keyboard.press("Escape");
  await toggle.click();
  await preview.getByRole("button", { name: "Count 0" }).click();
  await preview.getByRole("button", { name: "Count 1" }).waitFor();
  await notes.focus();
  await page.keyboard.press("Shift+F10");
  await front.getByRole("menuitem", { name: "Expand", exact: true }).click();
  await notes.locator("dialog[open]").waitFor();
  await halfOpacity();
  await page.keyboard.press("Escape");
  await notes.locator("dialog[open]").waitFor({ state: "hidden" });

  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Emulation.setEmulatedMedia", {
    features: [
      { name: "prefers-color-scheme", value: "dark" },
      { name: "prefers-reduced-transparency", value: "reduce" },
    ],
  });
  assert.equal((await pixels()).min, 255);
  await toggle.click();
  await select("Effects", "Liquid Glass");
  assert.equal(await surfaceFilter(panel), "none");
  assert.equal(await surfaceFilter(tab), "none");
  assert.equal((await pixels()).min, 255);
  await select("Effects", "Glass");
  assert.equal(await root.evaluate((e) => getComputedStyle(e, "::before").backdropFilter), "none");
  await select("Theme", "System");
  await select("Effects", "Wave");
  const wave = front.locator('[data-effects="wave"]');
  await wave.waitFor();
  assert.equal(
    await notes.evaluate((e) => getComputedStyle(e).backgroundColor),
    "rgba(0, 0, 0, 0)",
  );
  await toggle.click();
  await sameGround();
  await page.emulateMedia({ reducedMotion: "reduce" });
  assert.equal(await wave.evaluate((e) => getComputedStyle(e).animationName), "none");
  const waveGround = (await pixels()).samples[0];
  await toggle.click();
  await select("Effects", "None");
  await toggle.click();
  await front.locator('html[data-color-scheme="dark"]').waitFor();
  assert.notDeepEqual((await pixels()).samples[0], waveGround, "Wave tints the shared ground");
  await cdp.send("Emulation.setEmulatedMedia", {
    features: [{ name: "prefers-color-scheme", value: "light" }],
  });
  await cdp.detach();
  await front.locator('html[data-color-scheme="light"]').waitFor();
  await sameGround();
  assert.ok((await alpha()).every((a) => a === 255));
  assert.equal(await mounted.evaluate((e) => e.isConnected), true);
  assert.equal(await preview.locator("body").evaluate(() => window.canvasFixtureMount), frameId);
  await terminal.getByText("Retained terminal", { exact: false }).first().waitFor();

  await toggle.click();
  const heading = panel.getByRole("heading", { name: "Settings", exact: true });
  const mcp = panel.getByRole("checkbox", { name: /MCP/ });
  await mcp.uncheck();
  const undo = panel.getByRole("slider", { name: "Undo steps in a file", exact: true });
  const wheel = panel.getByRole("slider", { name: "Wheel speed", exact: true });
  const appearance = panel.getByRole("region", { name: "Appearance", exact: true });
  const language = panel.getByRole("combobox", { name: "Language", exact: true });
  const version = panel.getByText("Version", { exact: true });
  const sections = await Promise.all(
    [mcp, undo, wheel, appearance, language, version].map(
      async (locator) => (await locator.boundingBox()).y,
    ),
  );
  assert.deepEqual(
    sections,
    sections.toSorted((a, b) => a - b),
  );
  assert.deepEqual(
    await appearance
      .getByRole("combobox")
      .evaluateAll((picks) => picks.map((field) => field.getAttribute("aria-label"))),
    ["Theme", "Colors", "Style", "Effects"],
  );
  assert.equal(await panel.getByRole("slider").count(), 2);
  assert.equal(await panel.getByRole("checkbox").count(), 1);
  assert.equal(
    await panel.getByRole("button", { name: /^(Canvas|Page|Terminal|Other)$/ }).count(),
    0,
  );
  assert.ok(
    await panel.getByText(pkg.version, { exact: true }).isVisible(),
    "The running version stays visible without the update service",
  );
  assert.ok(
    await panel.evaluate((element) => {
      const style = getComputedStyle(element);
      return ["Top", "Right", "Bottom", "Left"].every(
        (side) =>
          parseFloat(style[`border${side}Width`]) > 0 &&
          style[`border${side}Color`] !== "rgba(0, 0, 0, 0)",
      );
    }),
    "Settings has a visible border on every side",
  );
  const dragTo = async (handle, x, y) => {
    await handle.hover();
    await page.mouse.down();
    await page.mouse.move(x, y, { steps: 8 });
    await page.mouse.up();
  };
  const start = await panel.boundingBox();
  const grab = await heading.boundingBox();
  await dragTo(heading, grab.x + grab.width / 2 + 180, grab.y + grab.height / 2 + 70);
  const moved = await panel.boundingBox();
  assert.ok(Math.abs(moved.x - start.x - 180) < 2 && Math.abs(moved.y - start.y - 70) < 2);
  await dragTo(
    panel.getByText("Undo steps in a file", { exact: true }),
    moved.x + 15,
    moved.y + 10,
  );
  assert.deepEqual(
    await panel.boundingBox(),
    moved,
    "Dragging a setting leaves the panel in place",
  );

  const insideWindow = async () => {
    const { x, y, width, height } = await panel.boundingBox();
    const viewport = page.viewportSize();
    assert.ok(
      x >= 0 && y >= 0 && x + width <= viewport.width + 1 && y + height <= viewport.height + 1,
    );
  };
  const viewport = page.viewportSize();
  await dragTo(heading, viewport.width - 1, viewport.height - 1);
  assert.ok((await panel.boundingBox()).x > moved.x);
  await insideWindow();
  await preview.getByRole("button", { name: "Count 1" }).click();
  await preview.getByRole("button", { name: "Count 2" }).waitFor();
  assert.ok(await panel.isVisible());
  await page.setViewportSize({ width: 640, height: 420 });
  await heading.hover();
  await insideWindow();
  await panel.getByRole("button", { name: "Close", exact: true }).click();
  await panel.waitFor({ state: "hidden" });
}
