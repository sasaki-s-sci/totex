import assert from "node:assert/strict";
import { installCanvasNative } from "./fixtures/canvas-native.mjs";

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
    const box = await canvas.boundingBox();
    assert.ok(box);
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2 + 100, box.y + box.height / 2 + 20, { steps: 5 });
    await page.mouse.up();
    const rotated = await canvas.screenshot();
    assert.equal(initial.equals(rotated), false, "Orbit changes rendered geometry");
    await page.mouse.down({ button: "right" });
    await page.mouse.move(box.x + box.width / 2 + 150, box.y + box.height / 2 + 50, { steps: 5 });
    await page.mouse.up({ button: "right" });
    assert.equal(rotated.equals(await canvas.screenshot()), false, "Pan changes rendered geometry");
    for (const format of ["stl", "gltf", "glb", "ply", "points", "fbx", "3mf", "dae", "local"]) {
      await page.getByLabel("Format").selectOption(format);
      await page.getByRole("status").waitFor({ state: "hidden" });
      assert.equal(await page.getByRole("alert").count(), 0, format);
      assert.equal(await canvas.count(), 1, format);
      assert.equal(await fit.isEnabled(), true, format);
      if (format === "fbx") await page.getByText(/textures were skipped/).waitFor();
      await canvas.hover();
      const before = await canvas.screenshot();
      await page.mouse.wheel(0, -400);
      assert.equal(before.equals(await canvas.screenshot()), false, `${format} draws geometry`);
    }
    await page.getByRole("region", { name: "Model" }).evaluate((element) => {
      element.style.width = "420px";
    });
    await page.waitForFunction(() => document.querySelector("canvas")?.style.width === "420px");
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
