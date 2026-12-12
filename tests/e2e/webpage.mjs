import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createServer } from "node:http";
import { fileURLToPath } from "node:url";
import { waitFor } from "./runtime.mjs";

// WebDriver controls the app shell only. Let the real page report what it sees,
// and use the test display's mouse to verify placement and hit testing.
export async function webpage(browser, step, display, file) {
  const pointer = (...coords) =>
    execFileSync("python3", [
      fileURLToPath(new URL("./drag.py", import.meta.url)),
      display,
      ...coords.map((value) => String(Math.round(value))),
    ]);
  const center = async (element) => {
    const { x, y } = await element.getLocation();
    const { width, height } = await element.getSize();
    return [x + width / 2, y + height / 2];
  };
  let version = 1;
  const loads = [];
  let dropped;
  let violation;
  let width;
  const server = createServer((request, response) => {
    if (request.method === "POST") {
      let body = "";
      request.on("data", (data) => {
        body += data;
      });
      request.on("end", () => {
        const data = JSON.parse(body);
        if (request.url === "/dropped") dropped = data;
        if (request.url === "/loaded") loads.push(data);
        if (request.url === "/violation") violation = data["csp-report"];
        if (request.url === "/width") width = data;
        response.writeHead(204).end();
      });
      return;
    }
    response.writeHead(200, {
      "Content-Type": "text/html",
      "Cache-Control": "max-age=3600",
      "X-Frame-Options": "DENY",
      "Content-Security-Policy": "frame-ancestors 'none'; report-uri /violation",
    });
    response.end(`<!doctype html><style>body{margin:0}a{display:block;padding:24px}</style>
      ${request.url === "/" ? '<a href="/details?view=compact#content">Details</a>' : `<h1>Version ${version}</h1>`}
      <script>
        const report = (path, data) => fetch(path, { method: "POST", body: JSON.stringify(data) });
        const measure = () => report("/width", innerWidth);
        window.addEventListener("resize", measure);
        measure();
        window.addEventListener("dragover", event => event.preventDefault());
        window.addEventListener("drop", event => {
          event.preventDefault();
          const file = event.dataTransfer.files[0];
          report("/dropped", { name: file.name, type: file.type, size: file.size });
        });
        report("/loaded", {
          text: document.body.innerText.trim(), href: location.href, top: window === top,
          bridge: !!(window.__TAURI_INTERNALS__ || window.__TOTEX_NATIVE__ || window.opener)
        });
      </script>`);
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const url = `http://127.0.0.1:${server.address().port}/`;
  const loaded = async (text, href) => {
    await waitFor(() => loads.at(-1)?.text === text, text);
    assert.deepEqual(loads.at(-1), { text, href, top: true, bridge: false });
  };
  try {
    await step("WebKit が iframe への埋め込みを拒否したことを確認する", async () => {
      await browser.execute((url) => {
        const frame = document.createElement("iframe");
        frame.id = "frame-policy-control";
        frame.src = url;
        document.body.append(frame);
      }, url);
      await waitFor(() => violation, "frame-ancestors violation report");
      assert.match(violation["violated-directive"], /frame-ancestors/);
      assert.equal(loads.length, 0);
      await browser.execute(() => document.getElementById("frame-policy-control").remove());
    });
    await step("同じ URL を通常のページとして開いて操作する", async () => {
      await browser.execute((url) => {
        window.dispatchEvent(new CustomEvent("totex:open-page", { detail: { url } }));
      }, url);
      const host = await browser.$(".canvas-webpage");
      await host.waitForDisplayed();
      assert.equal((await browser.$$("iframe.canvas-frame")).length, 0);
      await loaded("Details", url);
      const { x, y } = await host.getLocation();
      pointer(x + 30, y + 30);
      await loaded("Version 1", `${url}details?view=compact#content`);
    });
    await step("URL の移動先を保ち、再読み込みで最新の HTML を表示する", async () => {
      version = 2;
      await browser.execute(() => document.querySelector(".session-canvas:not([hidden])").focus());
      await browser.keys(["Shift", "F10"]);
      const refresh = await browser.$(
        '//li[@role="menuitem" and contains(.,"Refresh canvas pages")]',
      );
      await refresh.waitForDisplayed();
      await refresh.waitForStable();
      await refresh.click();
      await loaded("Version 2", `${url}details?view=compact#content`);
    });
    await step("エクスプローラーから URL ページにファイルをドロップする", async () => {
      // Select the file back in the shell before dragging across webviews.
      const source = await center(file);
      pointer(...source);
      await browser.pause(550);
      pointer(...source, ...(await center(await browser.$(".canvas-webpage"))));
      await waitFor(() => dropped, "page received the dropped image");
      assert.equal(dropped.name, "drop-test.png");
      assert.equal(dropped.type, "image/png");
      assert.ok(dropped.size > 0);
    });
    await step("ページを読み直さずに表示幅を広げて戻す", async () => {
      const before = loads.length;
      const narrow = width;
      await browser.$('[aria-label="Hide page sidebar"]').click();
      await waitFor(() => width > narrow + 30, "native page grew with the canvas");
      await browser.$('[aria-label="Show page sidebar"]').click();
      await waitFor(() => Math.abs(width - narrow) <= 1, "native page shrank with the canvas");
      assert.equal(loads.length, before);
    });
  } finally {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
}
