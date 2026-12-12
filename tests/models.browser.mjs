import assert from "node:assert/strict";
import { installCanvasNative } from "./fixtures/canvas-native.mjs";

async function verifyModelTools(page, canvas, box) {
  const button = (name) => page.getByRole("button", { name, exact: true });
  // Compare the geometry independently of the controls and their focus/hover styles.
  const drawing = () =>
    canvas.screenshot({
      style: ".model-tools { opacity: 0 } canvas { outline: none !important }",
    });
  const pan = async (buttonName) => {
    await button("Fit to view").click();
    const x = box.x + box.width / 2;
    const y = box.y + box.height / 2;
    await page.mouse.move(x, y);
    await page.mouse.down({ button: buttonName });
    await page.mouse.move(x + 60, y + 30, { steps: 4 });
    await page.mouse.up({ button: buttonName });
    return drawing();
  };
  await button("Fit to view").click();
  const icons = page.locator(".model-tools__bar button");
  assert.equal(await icons.count(), 4);
  assert.ok(
    await icons.evaluateAll((items) =>
      items.every(
        (item) =>
          item.getAttribute("aria-label") && item.querySelector("svg") && !item.textContent.trim(),
      ),
    ),
    "All toolbar buttons have icons and accessible names",
  );
  const initial = await drawing();
  const panned = await pan("middle");
  assert.ok(!initial.equals(panned), "Dragging the wheel moves the model");
  assert.ok(panned.equals(await pan("right")), "Middle and right drag produce the same pan");

  const lighting = button("Lighting");
  await lighting.press("Enter");
  await page.getByRole("slider", { name: "Brightness" }).and(page.locator(":focus")).waitFor();
  for (const name of ["Brightness", "Light direction", "Ambient light"]) {
    const slider = page.getByRole("slider", { name, exact: true });
    await slider.press("Home");
    assert.ok(!panned.equals(await drawing()), `${name} adjusts the lighting`);
    await button("Reset lighting").click();
    assert.ok(panned.equals(await drawing()), "Resetting lighting preserves the camera");
  }
  await page.keyboard.press("Escape");
  assert.equal(await lighting.getAttribute("aria-expanded"), "false");
  assert.ok(await lighting.evaluate((node) => document.activeElement === node));
  for (const name of ["Wireframe", "Ground grid"]) {
    await button(name).click();
    assert.equal(await button(name).getAttribute("aria-pressed"), "true");
    assert.ok(!panned.equals(await drawing()), `${name} changes the drawing`);
    await button(name).click();
    assert.ok(panned.equals(await drawing()), `${name} is reversible`);
  }
  const axes = page.locator(".model-axes");
  const orientation = () =>
    axes
      .locator("line")
      .evaluateAll((lines) =>
        lines.map((line) => [line.getAttribute("x2"), line.getAttribute("y2")]),
      );
  const oblique = await orientation();
  const dial = await axes.boundingBox();
  const x = dial.x + dial.width / 2;
  const y = dial.y + dial.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 32, y + 14, { steps: 5 });
  await page.mouse.up();
  assert.notDeepEqual(await orientation(), oblique, "The dial tracks its own drag");
  assert.ok(!panned.equals(await drawing()), "Dragging the dial orbits the camera");
  await button("Front").press("Enter");
  await button("Back").and(page.locator(":focus")).waitFor();
  const front = await drawing();
  assert.ok(!initial.equals(front), "The front view changes the camera angle");
  for (const name of ["Back", "Left", "Right", "Top", "Bottom", "Front"]) {
    const previous = await orientation();
    await button(name).click();
    assert.notDeepEqual(await orientation(), previous, name);
  }
  assert.ok(front.equals(await drawing()), "Axis snaps preserve the current pan and scale");
  await button("Fit to view").click();
  await button("Front").click();
  assert.ok(!front.equals(await drawing()), "Fit resets the pan before snapping");
  await button("Fit to view").click();
  assert.ok(initial.equals(await drawing()), "Fit restores the original camera");
  await button("Ground grid").click();
}

async function verifyAnimation(page, canvas) {
  const button = (name) => page.getByRole("button", { name, exact: true });
  const seek = page.getByRole("slider", { name: "Animation position" });
  const drawing = () => canvas.screenshot({ style: ".model-timeline { opacity: 0 }" });
  const position = () => seek.evaluate((input) => input.valueAsNumber);
  const start = await drawing();
  await seek.press("End");
  assert.equal(await position(), 2);
  assert.ok(!start.equals(await drawing()), "A single animated FBX rotation axis can be scrubbed");
  await seek.press("Home");
  assert.ok(start.equals(await drawing()), "Seeking back restores the original pose");
  await page.getByLabel("Format").selectOption("animated");
  await button("Next animation").waitFor();
  assert.equal(await seek.getAttribute("title"), "translation");
  await seek.fill("1.5");
  const moved = await drawing();
  await button("Next animation").click();
  assert.equal(await position(), 0);
  assert.equal(await seek.getAttribute("title"), "scale");
  await seek.fill("1.5");
  assert.ok(!moved.equals(await drawing()), "Switching clips applies the new animation");
  await seek.press("End");
  await button("Play animation").click();
  await page.waitForFunction(() => {
    const time = document.querySelector(".model-timeline input").valueAsNumber;
    return time > 0 && time < 3;
  });
  await button("Pause animation").click();
  const paused = await position();
  await page.evaluate(
    () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
  );
  assert.equal(await position(), paused);
  await button("Play animation").click();
  await button("Toggle active").click();
  await button("Play animation").waitFor();
  const hidden = await position();
  await button("Toggle active").click();
  assert.equal(await position(), hidden, "Hidden canvases pause playback and keep the playhead");
}

/** Render every supported format and exercise controls, replacement, and cleanup. */
export async function verifyModels(page, base = "http://127.0.0.1:18424") {
  const errors = [];
  const collect = (error) => errors.push(error.message);
  const requests = [];
  const record = (request) => {
    if (request.url().includes("preview-test.invalid")) requests.push(request.url());
  };
  page.on("pageerror", collect);
  page.on("request", record);
  try {
    await page.goto(`${base}/tests/fixtures/models.html`);
    const fit = page.getByRole("button", { name: "Fit to view", exact: true });
    await page.waitForFunction(
      () => document.querySelector("canvas") && !document.querySelector('[role="status"]'),
    );
    const canvas = page.locator("canvas");
    await canvas.hover();
    const initial = await canvas.screenshot();
    const context = await canvas.evaluateHandle((element) =>
      (element.getContext("webgl2") ?? element.getContext("webgl")).getExtension(
        "WEBGL_lose_context",
      ),
    );
    if (await context.evaluate((extension) => extension !== null)) {
      await context.evaluate((extension) => extension.loseContext());
      await page
        .getByRole("alert")
        .filter({ hasText: /WebGL is unavailable/ })
        .waitFor();
      await context.evaluate((extension) => extension.restoreContext());
      await page.getByRole("alert").waitFor({ state: "hidden" });
      assert.ok(
        initial.equals(await canvas.screenshot()),
        "Recover the drawing after context loss",
      );
    }
    await context.dispose();
    await page.mouse.wheel(0, -400);
    assert.equal(
      initial.equals(await canvas.screenshot()),
      false,
      "Zoom changes rendered geometry",
    );
    await fit.click();
    const axes = page.locator(".model-axes");
    const beforeOrbit = await axes.innerHTML();
    const box = await canvas.boundingBox();
    assert.ok(box);
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2 + 100, box.y + box.height / 2 + 20, { steps: 5 });
    await page.mouse.up();
    const rotated = await canvas.screenshot();
    assert.equal(initial.equals(rotated), false, "Orbit changes rendered geometry");
    assert.notEqual(await axes.innerHTML(), beforeOrbit, "The axes follow viewport rotation");
    await page.mouse.down({ button: "right" });
    await page.mouse.move(box.x + box.width / 2 + 150, box.y + box.height / 2 + 50, { steps: 5 });
    await page.mouse.up({ button: "right" });
    assert.equal(rotated.equals(await canvas.screenshot()), false, "Pan changes rendered geometry");
    await verifyModelTools(page, canvas, box);
    for (const format of ["stl", "gltf", "glb", "ply", "points", "fbx", "3mf", "dae", "local"]) {
      await page.getByLabel("Format").selectOption(format);
      await page.getByRole("status").waitFor({ state: "hidden" });
      assert.equal(await page.getByRole("alert").count(), 0, format);
      assert.equal(await canvas.count(), 1, format);
      assert.equal(await fit.isEnabled(), true, format);
      const grid = page.getByRole("button", { name: "Ground grid" });
      assert.equal(await grid.getAttribute("aria-pressed"), "false", format);
      for (const name of ["Lighting", "Wireframe"]) {
        const control = page.getByRole("button", { name, exact: true });
        assert.equal(await control.isVisible(), format !== "points", format);
      }
      assert.equal(await page.locator(".model-timeline").count(), format === "fbx" ? 1 : 0, format);
      if (format === "fbx") await page.getByText(/textures were skipped/).waitFor();
      await canvas.hover();
      const before = await canvas.screenshot();
      await page.mouse.wheel(0, -400);
      assert.equal(before.equals(await canvas.screenshot()), false, `${format} draws geometry`);
      if (format === "fbx") await verifyAnimation(page, canvas);
    }
    await page.getByLabel("Format").selectOption("animated");
    await page.locator(".model-timeline").waitFor();
    await page.getByRole("button", { name: "Lighting", exact: true }).click();
    const brightness = page.getByRole("slider", { name: "Brightness" });
    const track = await brightness.boundingBox();
    assert.ok(track.height > track.width, "Narrow panes keep the faders at the side");
    await page.mouse.click(track.x + track.width / 2, track.y + track.height / 4);
    assert.ok(Number(await brightness.inputValue()) > 200, "The upper end increases brightness");
    await page.getByRole("region", { name: "Model" }).evaluate((element) => {
      element.style.width = "180px";
      element.style.height = "160px";
    });
    await page.waitForFunction(() => document.querySelector("canvas")?.style.width === "180px");
    await page.getByRole("button", { name: "Reset lighting" }).click();
    const tools = page.locator(".model-tools");
    assert.ok(
      await tools.evaluate((node) => {
        const pane = node.parentElement.getBoundingClientRect();
        const dial = node.querySelector(".model-axes").getBoundingClientRect();
        const name = node.querySelector(".model-tools__name").getBoundingClientRect();
        const bar = node.querySelector(".model-tools__bar").getBoundingClientRect();
        const panel = node.querySelector(".model-tools__panel").getBoundingClientRect();
        const timeline = node.parentElement
          .querySelector(".model-timeline")
          .getBoundingClientRect();
        return (
          name.left >= pane.left &&
          name.bottom <= bar.top &&
          bar.right <= dial.left &&
          pane.right - dial.right < 16 &&
          dial.top - pane.top < 16 &&
          panel.bottom <= timeline.top
        );
      }),
      "The filename, tools and seek bar stay separate in a small pane",
    );
    await canvas.click({ position: { x: 3, y: 80 } });
    assert.equal(await brightness.count(), 0);
    await page.getByRole("button", { name: "Toggle broken", exact: true }).click();
    await page.getByRole("alert").waitFor();
    assert.equal(await canvas.count(), 0);
    await page.getByRole("button", { name: "Toggle broken", exact: true }).click();
    await page.waitForFunction(() => document.querySelector("canvas"));
    await page.getByRole("button", { name: "Toggle viewer", exact: true }).click();
    assert.equal(await canvas.count(), 0);
    await page.getByRole("button", { name: "Toggle viewer", exact: true }).click();
    await page.waitForFunction(() => document.querySelector("canvas"));
    for (const invalid of ["external", "cyclic", "cyclicDae", "largeDae"]) {
      await page.getByLabel("Format").selectOption(invalid);
      await page.getByRole("alert").waitFor();
      assert.equal(await canvas.count(), 0);
    }
    assert.deepEqual(requests, []);
    assert.deepEqual(errors, []);
  } finally {
    page.off("pageerror", collect);
    page.off("request", record);
  }
}

/** Exercise the actual explorer, file pane and keyboard routing with only host IO mocked. */
export async function verifyModelFiles(page, base = "http://127.0.0.1:18426") {
  await installCanvasNative(page);
  await page.addInitScript(() => {
    if (window.top !== window) return;
    const path = "/tmp/sample.PLY";
    const name = "sample.PLY";
    const source = [
      "ply",
      "format ascii 1.0",
      "element vertex 3",
      "property float x",
      "property float y",
      "property float z",
      "element face 1",
      "property list uchar int vertex_indices",
      "end_header",
      "-1 -1 0",
      "1 -1 0",
      "0 1 0",
      "3 0 1 2",
      "",
    ].join("\n");
    window.pageFiles[path] = source;
    window.canvasStates["terminal-one"].panes = [{ id: "new", kind: "empty" }];
    const invoke = window.__TAURI_INTERNALS__.invoke;
    window.__TAURI_INTERNALS__.invoke = async (cmd, args) => {
      const result = await invoke(cmd, args);
      if (args?.path === path && window.modelTooLarge) {
        const size = 17 * 1024 * 1024;
        if (cmd === "stat_file") return { size, modifiedMs: 2 };
        if (cmd === "read_file_data") return { path, name, size, data: null };
      }
      if (cmd === "read_directory" && args.path === "/tmp")
        result.entries.push({
          name,
          path,
          isDir: false,
          isSymlink: false,
          isHidden: false,
          size: source.length,
          modifiedMs: 0,
        });
      if (cmd === "read_file_data" && args.path === path)
        return { name, path, size: source.length, data: btoa(source) };
      return result;
    };
  });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`${base}/tests/fixtures/pages.html?canvas&onlyterminals`);
  await page.locator("#folder-sidebar").getByText("tmp", { exact: true }).first().click();
  await page.locator('[data-pick-row="/tmp/sample.PLY"]').dblclick();
  const canvas = page.locator('canvas[aria-label="sample.PLY"]');
  await canvas.waitFor();
  await canvas.focus();
  const pane = page.locator(".canvas-pane:has(.model-reading)");
  const filename = pane.getByText("sample.PLY", { exact: true });
  await filename.waitFor();
  assert.ok(
    await filename.evaluate((node) => {
      const label = node.getBoundingClientRect();
      const viewer = node.closest(".model-reading");
      const canvas = viewer.querySelector("canvas");
      const view = canvas.getBoundingClientRect();
      const bar = viewer.querySelector(".model-tools__bar").getBoundingClientRect();
      const text = document.createRange();
      text.selectNodeContents(node);
      return (
        getComputedStyle(node).fontFamily === getComputedStyle(viewer).fontFamily &&
        Math.abs(text.getBoundingClientRect().top - bar.top) < 4 &&
        label.left - view.left < 16 &&
        document.elementFromPoint(label.left + label.width / 2, label.top + label.height / 2) ===
          canvas
      );
    }),
    "The filename uses the UI font, aligns with the toolbar top and lets camera gestures through",
  );
  const before = await canvas.screenshot();
  await page.keyboard.press("Control+=");
  assert.equal(await pane.locator(".canvas-pane-zoom").getAttribute("data-zoom"), "1");
  assert.equal(before.equals(await canvas.screenshot()), false, "The camera zooms inside the pane");
  await page.keyboard.press("Control+0");
  assert.equal(before.equals(await canvas.screenshot()), true, "Reset fits the original view");
  const original = await canvas.elementHandle();
  await canvas.dblclick();
  const dialog = pane.getByRole("dialog");
  await dialog.waitFor();
  assert.ok(await canvas.evaluate((node, held) => node === held, original));
  const lighting = dialog.getByRole("button", { name: "Lighting", exact: true });
  await lighting.click();
  await dialog.getByRole("slider", { name: "Brightness" }).press("ArrowRight");
  await page.keyboard.press("Escape");
  assert.equal(await lighting.getAttribute("aria-expanded"), "false");
  assert.ok(await dialog.isVisible(), "Escape closes the tool panel before the expanded pane");
  await page.keyboard.press("Escape");
  // Native Escape removes the open attribute before the pane handles the close event.
  await dialog.waitFor({ state: "detached" });
  await canvas.focus();
  await page.keyboard.press("Enter");
  await dialog.waitFor();
  await page.getByRole("button", { name: "Fit to view", exact: true }).click();
  assert.ok(await canvas.evaluate((node, held) => node === held, original));
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "detached" });
  await original.dispose();
  const resizeFile = (tooLarge) =>
    page.evaluate((value) => {
      window.modelTooLarge = value;
      window.dispatchEvent(new Event("focus"));
    }, tooLarge);
  await resizeFile(true);
  await page.getByText("The file is too large to preview", { exact: true }).waitFor();
  assert.equal(await canvas.count(), 0);
  await resizeFile(false);
  await canvas.waitFor();
  const commands = await page.evaluate(() =>
    window.pageCalls.filter(({ args }) => args?.path === "/tmp/sample.PLY").map(({ cmd }) => cmd),
  );
  assert.ok(commands.includes("read_file_data"));
  assert.ok(!commands.includes("read_file_head"));
  assert.ok(!commands.includes("write_file"));
}
