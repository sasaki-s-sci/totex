import assert from "node:assert/strict";
import { installCanvasNative } from "./fixtures/canvas-native.mjs";

export async function verifyHiddenRestore(page, base = "http://127.0.0.1:18426") {
  await installCanvasNative(page);
  await page.addInitScript(() => {
    if (window.top !== window) return;
    const invoke = window.__TAURI_INTERNALS__.invoke;
    window.__TAURI_INTERNALS__.invoke = (cmd, args) =>
      cmd === "persistent_get" && args.name === "totex.relaunch"
        ? Promise.resolve({ values: { "canvas.hidden": { "terminal-one": ["notes", "live"] } } })
        : invoke(cmd, args);
  });
  await page.goto(`${base}/tests/fixtures/pages.html?canvas&onlyterminals&carried`);
  const canvas = page.locator('[data-session-canvas="terminal-one"]');
  await canvas.getByRole("heading", { name: "Review evidence" }).waitFor();
  await canvas
    .frameLocator(".canvas-frame")
    .frameLocator("iframe")
    .getByRole("heading", { name: "Development preview" })
    .waitFor();
  const sidebar = page.locator("#folder-sidebar");
  await sidebar.getByRole("button", { name: "Add a folder or repositories" }).waitFor();
  assert.equal(await sidebar.locator(".layout-box, .layout-hidden").count(), 0);
  assert.equal(await canvas.locator(":scope > [data-canvas-pane]:visible").count(), 2);
  assert.equal(
    await page.evaluate(() => window.pageCalls.some(({ cmd }) => cmd === "canvas_write")),
    false,
  );
  return { restoredPanesVisible: true, explorerWithoutLayoutBox: true };
}
