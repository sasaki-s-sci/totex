import assert from "node:assert/strict";
import { installCanvasNative } from "./fixtures/canvas-native.mjs";

export async function verifyTerminalInfo(page, base = "http://127.0.0.1:18426") {
  await installCanvasNative(page);
  await page.goto(`${base}/tests/fixtures/pages.html?canvas&grouped&onlyterminals`);
  const header = page.locator("#cli-sidebar .session-terminal:not([hidden]) .page__header");
  const hide = header.getByRole("button", { name: "Hide page sidebar", exact: true });
  for (const [number, id] of [
    [1, "terminal-one"],
    [2, "terminal-two"],
  ]) {
    await page.locator('[data-terminal-shown="true"] .xterm-helper-textarea').focus();
    await page.keyboard.press(`Control+${number}`);
    await page.locator(`[data-terminal="${id}"][data-terminal-shown="true"]`).waitFor();
    await hide.waitFor();
    assert.equal(await header.innerText(), "");
    assert.equal(await header.getAttribute("title"), null);
    assert.equal(await header.getByRole("status").count(), 0);
    await header.locator(".page__window-drag").waitFor();
  }
  await hide.click();
  await page.getByRole("button", { name: "Show page sidebar", exact: true }).click();
  await hide.waitFor();
  for (const name of ["Minimise", "Maximise", "Close"])
    await page.getByRole("button", { name, exact: true }).waitFor();
  assert.equal(
    await page.evaluate(() => window.pageCalls.some(({ cmd }) => cmd === "mcp_reports")),
    false,
    "The header does not poll terminal reports",
  );
  return { emptyHeader: true, sidebarControls: true, windowControls: true };
}
