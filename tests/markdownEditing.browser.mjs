import assert from "node:assert/strict";
import { installCanvasNative } from "./fixtures/canvas-native.mjs";

export async function verifyMarkdownEditing(page, base = "http://127.0.0.1:18422") {
  await installCanvasNative(page);
  const path = "/tmp/Notes.MD";
  await page.addInitScript((path) => {
    if (window !== window.top) return;
    window.pageFiles[path] = "# 設計メモ\r\n\r\n- [x] 下書き";
    window.canvasStates["terminal-one"].panes = [
      { id: "notes", kind: "file", path },
      { id: "plain", kind: "file", path: "/tmp/note.txt" },
    ];
  }, path);
  await page.goto(`${base}/tests/fixtures/pages.html?canvas&onlyterminals`);
  const pane = page.locator('[data-canvas-pane="notes"]');
  const editor = pane.getByRole("textbox");
  const gutter = pane.locator(".file-preview__gutter");
  await editor.focus();
  await page.keyboard.press("Control+End");
  await page.keyboard.press("Enter");
  assert.equal(await editor.textContent(), "# 設計メモ\n\n- [x] 下書き\n- [ ] ");
  await page.keyboard.insertText("確認");
  await page.keyboard.press("Tab");
  assert.match(await editor.textContent(), /\n {4}- \[ \] 確認$/);
  await page.keyboard.press("Shift+Tab");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Enter");
  await page.waitForFunction(() =>
    document
      .querySelector('[data-canvas-pane="notes"] .file-preview__gutter')
      .textContent.endsWith("5"),
  );
  assert.deepEqual((await gutter.textContent()).split("\n").filter(Boolean), [
    "1",
    "2",
    "3",
    "4",
    "5",
  ]);
  await page.keyboard.insertText("```js");
  await page.keyboard.press("Enter");
  await page.keyboard.insertText("let i = 0;");
  await page.keyboard.press("Control+s");
  const saved = "# 設計メモ\r\n\r\n- [x] 下書き\r\n- [ ] 確認\r\n```js\r\nlet i = 0;\r\n```";
  await page.waitForFunction(({ path, saved }) => window.pageFiles[path] === saved, {
    path,
    saved,
  });

  await page.keyboard.press("Control+Home");
  await page.keyboard.press("End");
  for (let i = 0; i < 4; i++) await page.keyboard.press("Shift+ArrowLeft");
  const selected = () => page.evaluate(() => window.getSelection().toString());
  assert.equal(await selected(), "設計メモ");
  await page.keyboard.press("Control+b");
  assert.ok((await editor.textContent()).startsWith("# **設計メモ**"));
  assert.equal(await selected(), "設計メモ");
  await page.keyboard.press("Control+z");
  assert.ok((await editor.textContent()).startsWith("# 設計メモ\n"));
  await page.keyboard.press("Control+Shift+z");
  assert.ok((await editor.textContent()).startsWith("# **設計メモ**"));
  await page.keyboard.press("Control+Shift+v");
  await pane.getByRole("heading", { name: "設計メモ" }).waitFor();
  assert.equal(await pane.locator("h1 strong").textContent(), "設計メモ");
  assert.equal(await pane.locator(".file-preview__gutter").count(), 0);

  const plain = page.locator('[data-canvas-pane="plain"]').getByRole("textbox");
  await plain.fill("- normal");
  await plain.press("End");
  await plain.press("Enter");
  await page.keyboard.insertText("second");
  await plain.press("Control+s");
  await page.waitForFunction(() => window.pageFileText === "- normal\nsecond");
  return "Markdown list editing, inline commands, grouped undo/redo, CRLF saves, line numbers and literal text input";
}
