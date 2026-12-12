import assert from "node:assert/strict";
import { installCanvasNative } from "./fixtures/canvas-native.mjs";

export async function verifyHtmlPreview(page, base = "http://127.0.0.1:18422") {
  await installCanvasNative(page);
  await page.addInitScript(() => {
    if (window.top !== window) return;
    window.pageFiles["/tmp/reorder.html"] = `<!doctype html><html lang="ja"><meta charset="utf-8">
      <link rel="stylesheet" href="style.css"><script type="module" src="page.js"></script>
      <h1>順番</h1><ol><li draggable="true" id="a">First</li><li id="b">Second</li></ol>
      <form action="next.html"><input name="q" value="done"><button>Continue</button></form>
      <a href="next.html">Next page</a></html>`;
  });
  await page.route("**/style.css", (r) =>
    r.fulfill({ contentType: "text/css", body: "li {padding: 16px} h1 {color: rgb(20, 70, 130)}" }),
  );
  await page.route("**/page.js", (r) =>
    r.fulfill({
      contentType: "text/javascript",
      body: `
    a.ondragstart = e => e.dataTransfer.setData("text/plain", a.id);
    b.ondragover = e => e.preventDefault();
    b.ondrop = e => { e.preventDefault(); if (e.isTrusted && e.dataTransfer.getData("text/plain") === "a") b.after(a); };
    localStorage.setItem("ready", "yes");`,
    }),
  );
  await page.route("**/next.html*", (r) =>
    r.fulfill({ contentType: "text/html", body: "<h1>Next page</h1>" }),
  );
  await page.goto(`${base}/tests/fixtures/html-preview.html`);
  const preview = page.frameLocator("iframe.html-reading");
  const heading = preview.getByRole("heading", { name: "順番" });
  await heading.waitFor();
  assert.equal(await heading.evaluate((el) => getComputedStyle(el).color), "rgb(20, 70, 130)");
  assert.equal(await heading.evaluate(() => localStorage.getItem("ready")), "yes");
  assert.equal(
    await heading.evaluate(() => {
      try {
        return !!parent.document;
      } catch {
        return false;
      }
    }),
    false,
  );
  await preview
    .getByText("First", { exact: true })
    .dragTo(preview.getByText("Second", { exact: true }));
  assert.deepEqual(await preview.locator("li").allTextContents(), ["Second", "First"]);
  await preview.getByRole("button", { name: "Continue" }).click();
  await preview.getByRole("heading", { name: "Next page" }).waitFor();
  assert.ok(page.frames().some((f) => new URL(f.url()).searchParams.get("q") === "done"));
}

export async function verifyHtmlOpening(page, base = "http://127.0.0.1:18422") {
  await installCanvasNative(page);
  await page.addInitScript(() => {
    if (window !== window.top) return;
    window.canvasStates["terminal-one"].panes = [
      { id: "draft", kind: "file", path: "/tmp/note.txt" },
    ];
    window.pageFiles["/tmp/site/index.html"] =
      "<body style='min-height:200vh'><button onclick=\"this.textContent='Done'\">Press</button></body>";
    const opening = new Promise((resolve) => (window.finishOpening = resolve));
    const watching = new Promise((resolve) => (window.finishWatching = resolve));
    window.watchRequests = [];
    const invoke = window.__TAURI_INTERNALS__.invoke;
    window.__TAURI_INTERNALS__.invoke = async (cmd, args) => {
      if (cmd === "html_preview_open") {
        window.openingHtml = true;
        await opening;
      }
      if (cmd === "watch_directories" && args.paths.includes("/tmp")) {
        window.watchRequests.push(args.paths);
        await watching;
      }
      return invoke(cmd, args);
    };
  });
  await page.goto(`${base}/tests/fixtures/pages.html?canvas&grouped&onlyterminals`);
  await page.waitForFunction(() => window.watchRequests.length > 0);
  await page.evaluate(() => {
    const canvas = window.canvasStates["terminal-one"];
    canvas.panes.push({ id: "html", kind: "file", path: "/tmp/site/index.html" });
    canvas.revision++;
  });
  await page.waitForFunction(() => window.openingHtml);
  const draft = page.getByRole("textbox", { name: "note.txt" });
  await draft.fill("Edit while the HTML is loading");
  await draft.press("Control+s");
  await page.waitForFunction(() => window.pageFileText === "Edit while the HTML is loading");
  await page.locator('[data-terminal-shown="true"] .xterm-helper-textarea').focus();
  await page.keyboard.press("Control+2");
  await page.locator('[data-terminal="terminal-two"][data-terminal-shown="true"]').waitFor();
  await page.keyboard.press("Control+1");
  await draft.waitFor();
  assert.equal(await page.evaluate(() => window.watchRequests.length), 1);
  await page.evaluate(() => window.finishWatching());
  await page.waitForFunction(() => window.watchRequests.at(-1)?.includes("/tmp/site"));
  await page.evaluate(() => window.finishOpening());
  const frame = page.frameLocator('[data-canvas-pane="html"] iframe');
  await frame.getByRole("button", { name: "Press" }).click();
  await frame.getByRole("button", { name: "Done" }).waitFor();
  await page.mouse.wheel(0, 200);
  await page.frame({ url: "http://127.0.0.1:18429/**" }).waitForFunction(() => scrollY > 0);
}
