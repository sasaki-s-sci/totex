import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { unlinkSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

/** Runs after smoke has closed the last terminal; uses real WebKit pointer input and file IO. */
export async function canvasDrops(browser, repository, step, display) {
  const path = join(repository, "drop-test.png");
  writeFileSync(
    path,
    Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGOQ8LL+DwACuAGd8psO1AAAAABJRU5ErkJggg==",
      "base64",
    ),
  );
  const file = await browser.$(`[data-pick-row="${path}"]`);
  await file.waitForDisplayed();
  const drag = async (target, edge = false) => {
    const from = await file.getLocation();
    const source = await file.getSize();
    const to = await target.getLocation();
    const bounds = await target.getSize();
    const x = Math.round(from.x + source.width / 2);
    const y = Math.round(from.y + source.height / 2);
    await browser.performActions([
      {
        type: "pointer",
        id: "file-drag",
        parameters: { pointerType: "mouse" },
        actions: [
          { type: "pointerMove", duration: 0, origin: "viewport", x, y },
          { type: "pointerDown", button: 0 },
          { type: "pointerMove", duration: 150, origin: "viewport", x: x + 10, y },
          {
            type: "pointerMove",
            duration: 400,
            origin: "viewport",
            x: Math.round(to.x + (edge ? 2 : bounds.width / 2)),
            y: Math.round(to.y + bounds.height / 2),
          },
          { type: "pointerUp", button: 0 },
        ],
      },
    ]);
  };
  await step("ターミナル未起動でも画像DnDで表示先を作る", async () => {
    assert.equal((await browser.$$("[data-session-canvas]")).length, 0);
    await drag(await browser.$("main .canvas-empty"));
    await browser.waitUntil(
      () =>
        browser.execute(() => {
          const image = document.querySelector(".session-canvas:not([hidden]) img");
          return image?.complete && image.naturalWidth === 1;
        }),
      { timeout: 20000, timeoutMsg: "The dropped image did not render in WebKit" },
    );
    assert.equal((await browser.$$("[data-session-canvas]")).length, 1);
    assert.equal((await browser.$$("[data-canvas-pane]")).length, 1);
  });
  await step("画像DnDでページを左右に分割する", async () => {
    await drag(await browser.$(".session-canvas:not([hidden])"), true);
    await browser.waitUntil(
      () =>
        browser.execute(() => {
          const canvas = document.querySelector(".session-canvas:not([hidden])");
          const panes = [...canvas.querySelectorAll("[data-canvas-pane]")];
          return (
            panes.length === 2 &&
            panes.every((pane) => {
              const image = pane.querySelector("img");
              return (
                image?.complete &&
                image.naturalWidth === 1 &&
                Math.abs(pane.clientWidth / canvas.clientWidth - 0.5) < 0.02
              );
            })
          );
        }),
      { timeout: 20000, timeoutMsg: "Image edge drop did not split the Linux canvas" },
    );
    assert.equal((await browser.$$("[data-session-canvas]")).length, 1);
  });
  const htmlPath = join(repository, "preview.html");
  await step("開いた HTML を外部から書き換え、プレビューとソースで確認する", async () => {
    writeFileSync(
      join(repository, "order.js"),
      `
      first.ondragstart = e => e.dataTransfer.setData("text/plain", first.id);
      second.ondragover = e => e.preventDefault();
      second.ondrop = e => {
        e.preventDefault();
        if (e.isTrusted && e.dataTransfer.getData("text/plain") === "first") second.after(first);
      };
      document.body.dataset.ready = "yes";
    `,
    );
    writeFileSync(
      htmlPath,
      `<h1>Before editing</h1><ol>
      <li id="first" draggable="true">First</li><li id="second">Second</li></ol>
      <form action="next.html"><button>Continue</button></form>
      <style>li {padding: 8px}</style><script type="module" src="./order.js"></script>`,
    );
    writeFileSync(join(repository, "next.html"), "<h1>Next page</h1>");
    const row = await browser.$(`[data-pick-row="${htmlPath}"]`);
    await row.waitForDisplayed();
    await row.doubleClick();
    const frame = await browser.$("iframe.html-reading");
    await frame.waitForDisplayed();
    const position = await frame.getLocation();
    await browser.switchFrame(frame);
    await browser.$("h1=Before editing").waitForDisplayed();
    await browser.$('body[data-ready="yes"]').waitForExist();
    const dragPoint = (selector) =>
      browser.execute(
        (selector, position) => {
          const rect = document.querySelector(selector).getBoundingClientRect();
          return {
            x: Math.round(position.x + rect.left + 12),
            y: Math.round(position.y + rect.top + rect.height / 2),
          };
        },
        selector,
        position,
      );
    const first = await dragPoint("#first");
    const second = await dragPoint("#second");
    execFileSync("python3", [
      fileURLToPath(new URL("./drag.py", import.meta.url)),
      display,
      ...[first.x, first.y, second.x, second.y].map(String),
    ]);
    await browser.$("ol > #second:first-child").waitForExist();
    await browser.$("button=Continue").click();
    await browser.$("h1=Next page").waitForDisplayed();
    const updated = "<h1>Changed on disk</h1>";
    writeFileSync(htmlPath, updated);
    const heading = await browser.$("h1=Changed on disk");
    await heading.waitForDisplayed();
    await heading.click({ button: "right" });
    await browser.switchToParentFrame();
    await browser.$('//li[@role="menuitem" and contains(.,"Open as text")]').click();
    const editor = await browser.$('[role="textbox"][aria-label="preview.html"]');
    await editor.waitForDisplayed();
    assert.equal(await editor.getText(), updated);
  });
  await step("URLで開いたページは移動先を保ち、再読み込みで最新のHTMLを表示する", async () => {
    let version = 1;
    const server = createServer((request, response) => {
      response.writeHead(200, { "Content-Type": "text/html", "Cache-Control": "max-age=3600" });
      response.end(
        request.url === "/"
          ? '<a href="/details?view=compact#content">Details</a>'
          : `<h1>Version ${version}</h1>`,
      );
    });
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const url = `http://127.0.0.1:${server.address().port}/`;
    const enterPage = async () => {
      const wrapper = await browser.$("iframe.canvas-frame");
      await wrapper.waitForDisplayed();
      await browser.switchFrame(wrapper);
      await browser.switchFrame(await browser.$("iframe"));
    };
    try {
      await browser.execute((url) => {
        window.dispatchEvent(new CustomEvent("totex:open-page", { detail: { url } }));
      }, url);
      await enterPage();
      await browser.$("a=Details").click();
      await browser.$("h1=Version 1").waitForDisplayed();
      await browser.switchToParentFrame();
      await browser.switchToParentFrame();
      version = 2;
      await browser.execute(() => document.querySelector(".session-canvas:not([hidden])").focus());
      await browser.keys(["Shift", "F10"]);
      await browser.$('//li[@role="menuitem" and contains(.,"Refresh canvas pages")]').click();
      await enterPage();
      await browser.$("h1=Version 2").waitForDisplayed();
      assert.equal(
        await browser.execute(() => location.href),
        `${url}details?view=compact#content`,
      );
      await browser.switchToParentFrame();
      await browser.switchToParentFrame();
    } finally {
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
    }
  });
  await step("Ctrl+Shift+X でキャンバスと両方のターミナルを閉じる", async () => {
    await browser.$(".canvas-tab").moveTo();
    await browser.$('.canvas-tab [aria-label="New terminal"]').click();
    const sessions = () => browser.execute(() => window.__TOTEX_NATIVE__.invoke("pty_sessions"));
    await browser.waitUntil(async () => (await sessions()).length === 2);
    await browser.$('#cli-sidebar [data-terminal-shown="true"] .xterm-screen').click();
    await browser.keys(["Control", "Shift", "x"]);
    await browser.$("[data-session-canvas]").waitForExist({ reverse: true });
    assert.deepEqual(await sessions(), []);
  });
  unlinkSync(path);
  unlinkSync(htmlPath);
  unlinkSync(join(repository, "order.js"));
  unlinkSync(join(repository, "next.html"));
}
