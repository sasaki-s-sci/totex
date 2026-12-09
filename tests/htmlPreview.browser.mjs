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
