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
  const chord = (type, keys) =>
    browser.performActions([
      { type: "key", id: "terminal-keyboard", actions: keys.map((value) => ({ type, value })) },
    ]);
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
          document.body.style.backgroundColor = "#d3f2ec";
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
    await step("Ctrl+Tab を押したまま Web ページとエディターをドラッグで入れ替える", async () => {
      const before = loads.length;
      const host = await browser.$(".canvas-webpage");
      const editor = await browser.$('.canvas-pane:has([role="textbox"])');
      const target = await center(editor);
      await browser.$('#cli-sidebar [data-terminal-shown="true"] .xterm-screen').click();
      await chord("keyDown", ["\uE009", "\uE004"]);
      try {
        const preview = await browser.$("[data-arranging] .canvas-webpage img[src]");
        await preview.waitForDisplayed();
        // The live page changed color after its last navigation. The preview
        // must contain that change, even when the site forbids framing.
        const pixel = await browser.execute((image) => {
          const context = document.createElement("canvas").getContext("2d");
          context.drawImage(
            image,
            -Math.floor(image.naturalWidth / 2),
            -Math.floor(image.naturalHeight / 2),
          );
          return [...context.getImageData(0, 0, 1, 1).data];
        }, preview);
        assert.deepEqual(pixel, [211, 242, 236, 255]);
        pointer(...(await center(host)), ...target);
        await browser.waitUntil(async () => {
          const position = await center(host);
          return position.every((value, axis) => Math.abs(value - target[axis]) < 2);
        });
      } finally {
        await chord("keyUp", ["\uE004", "\uE009"]);
      }
      await browser.$(".canvas-webpage img[src]").waitForExist({ reverse: true });
      const size = await host.getSize();
      await waitFor(() => Math.abs(width - size.width) <= 9, "native page moved to its new slot");
      assert.equal(loads.length, before);
    });
    await step("Ctrl+Shift+Tab と ＋／－ で選択中の Web ページの枠を伸縮する", async () => {
      const before = loads.length;
      const narrow = width;
      await browser.$('[aria-label="Hide page sidebar"]').click();
      await waitFor(() => width > narrow + 30, "space for resizing the selected page");
      const host = await browser.$(".canvas-webpage");
      await host.waitForStable();
      pointer(...(await center(host)));
      await browser.$("[data-selected] .canvas-webpage").waitForExist();
      const original = (await host.getSize()).width;
      await browser.execute(() => document.querySelector(".session-canvas:not([hidden])").focus());
      await chord("keyDown", ["\uE009", "\uE008", "\uE004"]);
      try {
        await browser.$("[data-arranging] .canvas-webpage img[src]").waitForDisplayed();
        // On this small display the neighboring image already occupies the minimum width.
        await chord("keyDown", ["-"]);
        await chord("keyUp", ["-"]);
        await browser.waitUntil(async () => (await host.getSize()).width < original - 14);
        await chord("keyDown", ["="]);
        await chord("keyUp", ["="]);
        await browser.waitUntil(async () => Math.abs((await host.getSize()).width - original) <= 1);
        assert.equal(
          await browser.$("[data-selected] .canvas-pane-zoom").getAttribute("data-zoom"),
          "1",
        );
      } finally {
        await chord("keyUp", ["\uE004", "\uE008", "\uE009"]);
      }
      await browser.$('[aria-label="Show page sidebar"]').click();
      await waitFor(() => Math.abs(width - narrow) <= 1, "the original page width was restored");
      assert.equal(loads.length, before);
    });
  } finally {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
}
