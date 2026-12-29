import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { installCanvasNative } from "./fixtures/canvas-native.mjs";

const documentText = String.raw`<style>h1 { color: rgb(20, 90, 70) } .canvas-pane { display:none } </style>

# 仕様

[TOC]

<span style="color: rgb(130, 70, 20)" onclick="window.injected = true">HTML</span>

<script>window.injected = true</script>
<a href="javascript:alert(1)">Blocked</a>

> [!NOTE]
> GitHub alert with **bold**.

| 数式 | 計算 |
|:--|--:|
| $x_1$ | 1 |
| $x_2$ | 2 |

- [x] 完了
- [ ] 未完了

$$
\sum_{i=1}^{n} x_i
$$

~~~math
\frac{1}{2}
~~~

~~~mermaid
not a diagram
~~~

~~~mermaid
flowchart LR
  A[入力] --> B[出力]
~~~

~~~ts
const x = 1 < 2;
~~~

<details><summary>More</summary><p id="more-info">Hidden target</p></details>

[Open details](#more-info) · [Related](./next.md) · 参照[^日本語]

![image](./picture%20one.png)
<video src="movie.webm" autoplay poster="./picture%20one.png"></video>
<audio autoplay><source src="sound.ogg"></audio>
<iframe title="Inline" srcdoc="<h3>Inner HTML</h3>" sandbox="allow-same-origin allow-scripts"></iframe>
<iframe title="Local" src="./example.html" allow="camera *"></iframe>
<iframe title="Invalid" src="javascript:alert(1)"></iframe>

## 結果

## 結果

[^日本語]: 脚注`;

export async function verifyMarkdownReading(page, base = "http://127.0.0.1:18422") {
  await installCanvasNative(page);
  const video = await readFile(new URL("./fixtures/canvas-video.webm", import.meta.url));
  await page.route("**/asset/*movie.webm*", (route) =>
    route.fulfill({ contentType: "video/webm", body: video }),
  );
  await page.emulateMedia({ colorScheme: "light" });
  await page.addInitScript((text) => {
    if (window.top !== window) return;
    const path = "/tmp/guide/README.md";
    window.pageFiles[path] = text;
    window.pageFiles["/tmp/guide/example.html"] = "<h2>Local page</h2>";
    const next = "/tmp/guide/next.md";
    window.pageFiles[next] =
      `# Related document\n\n${"A long paragraph.\n\n".repeat(3600)}## Last section`;
    const native = window.__TAURI_INTERNALS__.invoke;
    window.__TAURI_INTERNALS__.invoke = async (cmd, args) => {
      const result = await native(cmd, args);
      if (cmd === "read_file_head" && args.path === next && !args.markdownPreview) {
        result.text = result.text.slice(0, 65536);
        result.truncated = true;
      }
      return result;
    };
    window.canvasStates["terminal-one"].panes = [
      { id: "doc", kind: "file", path, view: "preview" },
      {
        id: "other",
        kind: "markdown",
        text: "# 仕様\n\nInline $y$.\n\n~~~dockerfile\nFROM busybox\n~~~",
      },
    ];
  }, documentText);
  await page.goto(`${base}/tests/fixtures/pages.html?canvas&onlyterminals`);
  const doc = page.locator('[data-canvas-pane="doc"]');
  const other = page.locator('[data-canvas-pane="other"]');
  const scroll = doc.locator(".file-preview__markdown");
  const color = (el) => el.evaluate((e) => getComputedStyle(e).color);
  await doc.locator(".markdown h1").waitFor();
  assert.equal(await color(doc.locator("h1")), "rgb(20, 90, 70)");
  assert.notEqual(await color(other.locator("h1")), "rgb(20, 90, 70)");
  assert.equal(await color(doc.getByText("HTML", { exact: true })), "rgb(130, 70, 20)");
  await doc.getByText("HTML", { exact: true }).click();
  assert.equal(await page.evaluate(() => window.injected), undefined);
  assert.equal(await doc.locator("script, [onclick], [autoplay], a[href]").count(), 0);
  assert.equal(await doc.getByRole("link", { name: "Blocked" }).count(), 0);
  assert.equal(await doc.locator("blockquote.markdown-alert--note strong").textContent(), "bold");
  assert.equal(await doc.locator("input:checked").count(), 1);

  await other.locator(".katex").waitFor();
  await other.locator("code.language-dockerfile.hljs").waitFor();
  await doc.locator(".katex-display").nth(1).waitFor();
  assert.equal(await doc.locator("table .katex").count(), 2);
  const diagram = doc.locator("img.markdown-diagram");
  await diagram.waitFor();
  assert.ok(await diagram.evaluate((img) => img.complete && img.naturalWidth > 0));
  assert.equal(await doc.locator("code.language-mermaid").textContent(), "not a diagram\n");
  const light = await diagram.getAttribute("src");
  await page.emulateMedia({ colorScheme: "dark" });
  await page.waitForFunction(
    ({ node, before }) => node.querySelector(".markdown-diagram")?.src !== before,
    { node: await doc.locator(".markdown").elementHandle(), before: light },
    { timeout: 6000 },
  );
  assert.equal(await doc.locator("code.hljs .hljs-keyword").textContent(), "const");
  await doc.getByRole("button", { name: "Copy code" }).click();
  assert.equal(
    await page.evaluate(
      () =>
        window.pageCalls.find(({ cmd }) => cmd === "plugin:clipboard-manager|write_text")?.args
          .text,
    ),
    "const x = 1 < 2;",
  );

  await doc.getByRole("link", { name: "Open details" }).press("Enter");
  await doc.locator("details[open] #more-info").waitFor();
  assert.match(await doc.locator('img[alt="image"]').getAttribute("src"), /^data:image\/png/);
  assert.equal(await doc.locator("video[controls][poster], audio[controls]").count(), 2);
  const player = doc.locator("video");
  await page.waitForFunction((el) => el.readyState >= 1, await player.elementHandle(), {
    timeout: 6000,
  });
  assert.ok(await player.evaluate((el) => el.paused && el.duration > 0));
  assert.equal(await doc.locator("iframe").count(), 2);
  const local = doc.locator('iframe[title="Local"]');
  assert.equal(await local.getAttribute("allow"), null);
  assert.doesNotMatch(await local.getAttribute("sandbox"), /same-origin|top-navigation/);
  assert.equal(await doc.locator('iframe[title="Inline"]').getAttribute("sandbox"), "");
  await local.scrollIntoViewIfNeeded();
  await doc.frameLocator('iframe[title="Inline"]').getByText("Inner HTML").waitFor();
  await doc.frameLocator('iframe[title="Local"]').getByText("Local page").waitFor();

  assert.equal(await doc.locator("h2").nth(1).getAttribute("id"), "結果-1");
  await doc.locator(".markdown-toc a").last().click();
  assert.ok(await scroll.evaluate((el) => el.scrollTop > 0));
  assert.equal(await other.locator(".file-preview__markdown").evaluate((el) => el.scrollTop), 0);
  await doc.locator("sup a").first().click();
  assert.equal(
    await scroll.evaluate((el) => Math.round(el.scrollHeight - el.scrollTop - el.clientHeight)),
    0,
  );
  await doc.locator(".footnotes a").click();
  assert.ok(await scroll.evaluate((el) => el.scrollTop + el.clientHeight < el.scrollHeight));

  const paths = await page.evaluate(() =>
    window.pageCalls
      .filter(({ cmd }) => ["read_file_data", "media_file", "html_preview_open"].includes(cmd))
      .map(({ args }) => args.path),
  );
  for (const name of ["movie.webm", "sound.ogg", "picture one.png", "example.html"])
    assert.ok(paths.includes(`/tmp/guide/${name}`), name);
  assert.ok(
    await page.evaluate(() =>
      window.pageCalls.some(({ cmd, args }) => cmd === "read_file_head" && args.markdownPreview),
    ),
  );
  await doc.getByRole("link", { name: "Related" }).click();
  const related = page.locator(".canvas-pane").filter({ hasText: "Related document" });
  await related.getByRole("heading", { name: "Last section" }).waitFor();
  await related.locator(".page").press("Control+Shift+v");
  await related.locator(".file-preview__text").waitFor();
  assert.equal(await related.getByRole("textbox").count(), 0);
  assert.doesNotMatch(await related.locator(".file-preview__text").textContent(), /Last section/);
  await related.locator(".page").press("Control+Shift+v");
  await related.getByRole("heading", { name: "Last section" }).waitFor();
  await doc.focus();
  await doc.locator(".page").press("Control+Shift+v");
  await doc.getByRole("textbox").waitFor();
  await page.waitForFunction(() =>
    window.pageCalls.some(({ cmd }) => cmd === "html_preview_close"),
  );
  assert.equal(
    await page.evaluate(() => window.pageCalls.filter(({ cmd }) => cmd === "write_file").length),
    0,
  );
  return "Markdown file and canvas previews, scoped HTML, math, diagrams, media, copying and navigation";
}
