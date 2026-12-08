import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { installCanvasNative } from "./fixtures/canvas-native.mjs";

const bridge = new URL("../src-tauri/src/frame_context_menu.js", import.meta.url);

async function rightClickWithoutBrowserMenu(frame, target) {
  await frame.evaluate(() => {
    window.addEventListener(
      "contextmenu",
      (event) => {
        window.lastNativeMenu = event;
      },
      { capture: true, once: true },
    );
  });
  await target.click({ button: "right" });
  assert.deepEqual(
    await frame.evaluate(() => ({
      trusted: window.lastNativeMenu.isTrusted,
      prevented: window.lastNativeMenu.defaultPrevented,
    })),
    { trusted: true, prevented: true },
  );
}

export async function verifyCanvasContextMenu(page, base = "http://127.0.0.1:18422") {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.addInitScript({ content: await readFile(bridge, "utf8") });
  await installCanvasNative(page);
  const attempted = [];
  await page.route("http://forbidden.invalid/**", (route) => {
    attempted.push(route.request().url());
    return route.abort();
  });
  await page.route("http://127.0.0.1:18424/context", (route) =>
    route.fulfill({
      contentType: "text/html",
      body: `<!doctype html><h1>Live page</h1><button onclick="this.textContent='Clicked'">Click me</button>
      <label>Input <input></label><p id="selection">Selectable page content</p>
      <iframe src="http://127.0.0.1:18425/nested" style="margin:25px;border:3px solid;width:80%;height:160px"></iframe>
      <script>window.addEventListener('contextmenu',event=>{event.preventDefault();window.pageMenu=true});</script>`,
    }),
  );
  await page.route("http://127.0.0.1:18425/nested", (route) =>
    route.fulfill({
      contentType: "text/html",
      body: `<!doctype html><h2>Nested foreign page</h2><button onclick="this.textContent='Nested clicked'">Nested button</button>
      <script>window.addEventListener('contextmenu',event=>{event.preventDefault();window.pageMenu=true});</script>`,
    }),
  );
  await page.addInitScript(() => {
    if (window.top !== window) return;
    window.pageFiles["/tmp/context.html"] = `<h1>HTML evidence</h1><p>Selectable HTML content</p>
      <script>window.contentExecuted=true</script><button onclick="window.contentExecuted=true">Blocked handler</button>
      <img src="http://forbidden.invalid/image"><style>@import url('http://forbidden.invalid/style');</style>
      <a href="http://forbidden.invalid/navigation" target="_top">Blocked link</a>
      <form action="http://forbidden.invalid/form"><input><button>Submit</button></form>`;
    window.canvasStates["terminal-one"].panes = [
      { id: "html", kind: "file", path: "/tmp/context.html" },
      { id: "live", kind: "iframe", url: "http://127.0.0.1:18424/context" },
    ];
    window.canvasStates["terminal-two"].panes = [
      { id: "hidden-html", kind: "file", path: "/tmp/context.html", view: "preview" },
      { id: "code", kind: "code", text: "const retained = true;" },
    ];
  });
  await page.goto(`${base}/tests/fixtures/pages.html?canvas&grouped&onlyterminals`);
  await rightClickWithoutBrowserMenu(page, page.locator(".canvas-header-space"));
  await rightClickWithoutBrowserMenu(
    page,
    page.locator('[data-terminal-shown="true"] .xterm-screen'),
  );
  assert.equal(await page.getByRole("menu").count(), 0);
  const folder = page.locator('[data-folder-pane="0"]');
  await folder.getByRole("button", { name: "tmp", exact: true }).last().click();
  await rightClickWithoutBrowserMenu(page, folder.locator('[data-pick-row="/tmp/sub"]'));
  await page.getByRole("menuitem", { name: "Rename", exact: true }).click();
  await rightClickWithoutBrowserMenu(page, folder.locator("input"));
  assert.equal(
    await page.getByRole("menu").count(),
    0,
    "Naming fields suppress both browser and parent menus",
  );
  await folder.locator("input").press("Escape");
  const html = page.locator('[data-canvas-pane="html"]').frameLocator("iframe");
  await html.getByRole("heading", { name: "HTML evidence" }).waitFor();
  await html.getByRole("heading", { name: "HTML evidence" }).click();
  await page.keyboard.press("Control+=");
  await page.waitForFunction(
    () =>
      document.querySelector('[data-canvas-pane="html"] .canvas-pane-zoom').dataset.zoom === "1.25",
  );
  await page.keyboard.press("Control+0");
  const live = page.frame({ url: "http://127.0.0.1:18424/context" });
  assert.ok(live);
  await live.getByRole("button", { name: "Click me", exact: true }).click();
  await live.getByRole("button", { name: "Clicked", exact: true }).waitFor();
  await live.getByRole("textbox").fill("Input still works");
  assert.equal(await live.getByRole("textbox").inputValue(), "Input still works");
  await live.getByText("Selectable page content").selectText();
  assert.equal(await live.evaluate(() => getSelection().toString()), "Selectable page content");

  await live.getByRole("heading", { name: "Live page" }).click({ button: "right" });
  await live.waitForFunction(() => window.pageMenu);
  assert.equal(await page.getByRole("menu").count(), 0);
  const nested = page.frame({ url: "http://127.0.0.1:18425/nested" });
  assert.ok(nested);
  await nested.getByRole("button", { name: "Nested button" }).click();
  await nested.getByRole("button", { name: "Nested clicked" }).waitFor();
  const target = nested.getByRole("heading", { name: "Nested foreign page" });
  await target.click({ button: "right" });
  await nested.waitForFunction(() => window.pageMenu);
  assert.equal(await page.getByRole("menu").count(), 0);
  await target.click();
  await page.keyboard.press("Control+=");
  await page.waitForFunction(
    () =>
      document.querySelector('[data-canvas-pane="live"] .canvas-pane-zoom').dataset.zoom === "1.25",
  );
  await page.keyboard.press("Control+0");

  await html.getByRole("heading", { name: "HTML evidence" }).click({ button: "right" });
  await page.getByRole("menuitem", { name: "Open as text", exact: true }).click();
  const source = page.getByRole("textbox", { name: "context.html", exact: true });
  await source.waitFor();
  await page.evaluate(() => {
    window.pageWriteRefused = true;
  });
  await source.fill(`${await source.textContent()}<p>Edited preview</p>`);
  await source.click({ button: "right" });
  await page.getByRole("menuitem", { name: "Open as previewer", exact: true }).click();
  await page.locator(".canvas-error").waitFor();
  assert.equal(await source.isVisible(), true, "A failed save keeps the source editor");
  await page.evaluate(() => {
    window.pageWriteRefused = false;
  });
  await source.click({ button: "right" });
  await page.getByRole("menuitem", { name: "Open as previewer", exact: true }).click();
  await html.getByText("Edited preview", { exact: true }).waitFor();
  await page.locator('[data-canvas-pane="html"]').focus();
  await page.keyboard.press("Shift+F10");
  await page.getByRole("menuitem", { name: "Expand", exact: true }).waitFor();
  await page.keyboard.press("Escape");
  await html.getByRole("button", { name: "Blocked handler" }).click();
  await html.getByText("Blocked link", { exact: true }).click();
  const htmlFrame = await page.locator('[data-canvas-pane="html"] iframe').elementHandle();
  const document = await htmlFrame.contentFrame();
  assert.deepEqual(
    await document.evaluate(() => ({
      executed: !!window.contentExecuted,
      bridge: typeof window.__TAURI_INTERNALS__,
      form: !!document.querySelector("form"),
      script: !!document.querySelector("script"),
      originIsolated: (() => {
        try {
          void parent.document;
          return false;
        } catch {
          return true;
        }
      })(),
    })),
    { executed: false, bridge: "undefined", form: false, script: false, originIsolated: true },
  );
  await document.evaluate(() => {
    const script = document.createElement("script");
    script.textContent = "window.contentExecuted=true";
    document.body.append(script);
  });
  assert.equal(
    await document.evaluate(() => !!window.contentExecuted),
    false,
    "CSP independently blocks inserted document scripts",
  );
  assert.deepEqual(attempted, []);

  await page.locator('[data-session-canvas="terminal-one"]').focus();
  await page.keyboard.press("Control+2");
  const hidden = page.locator('[data-canvas-pane="hidden-html"]').frameLocator("iframe");
  await hidden.getByRole("heading", { name: "HTML evidence" }).click({ button: "right" });
  await page.getByRole("menuitem", { name: "Open as text", exact: true }).waitFor();
  await page.keyboard.press("Escape");
  await page.locator('[data-canvas-pane="code"]').click({ button: "right" });
  assert.equal(await page.getByRole("menu").count(), 0);
  assert.equal(await page.locator('[data-canvas-pane="hidden-html"]').count(), 1);

  await page.locator('[data-canvas-pane="code"]').focus();
  await page.keyboard.press("Shift+F10");
  await page.getByRole("menuitem", { name: "Add pane", exact: true }).click();
  const empty = page.locator('[data-session-canvas="terminal-two"] [data-canvas-kind="empty"]');
  await empty.click({ button: "right" });
  await page.getByRole("menuitem", { name: "Remove pane", exact: true }).click();
  await empty.waitFor({ state: "detached" });
  assert.equal(await page.locator('[data-canvas-pane="html"]').count(), 1);
  return {
    htmlFileViewMenu: true,
    pageHandlersPreserved: true,
    emptyPageMenu: true,
    keyboardMenu: true,
    nestedZoom: true,
    scriptlessHtml: true,
    initialHiddenPane: true,
  };
}

export async function verifyHtmlExplorerOpening(page, base = "http://127.0.0.1:18422") {
  await installCanvasNative(page);
  await page.addInitScript(() => {
    if (window.top !== window) return;
    window.pageFiles["/tmp/report.HTM"] = "<h1>Report preview</h1>";
    const native = window.__TAURI_INTERNALS__;
    const invoke = native.invoke;
    native.invoke = async (cmd, args) => {
      const value = await invoke(cmd, args);
      if (cmd === "read_directory" && args.path === "/tmp") {
        value.entries.push({
          ...value.entries[0],
          name: "report.HTM",
          path: "/tmp/report.HTM",
          isDir: false,
        });
      }
      return value;
    };
  });
  await page.goto(`${base}/tests/fixtures/pages.html?canvas&onlyterminals&no-sessions`);
  const folder = page.locator('[data-folder-pane="0"]');
  await folder.getByRole("button", { name: "tmp", exact: true }).last().click();
  const file = folder.locator('[data-pick-row="/tmp/report.HTM"]');
  await file.click({ button: "right" });
  await page.getByRole("menuitem", { name: "Open as text", exact: true }).click();
  const canvas = page.locator("[data-session-canvas]:not([hidden])");
  const source = canvas.getByRole("textbox", { name: "report.HTM", exact: true });
  await source.waitFor();
  assert.equal(await source.textContent(), "<h1>Report preview</h1>");
  await file.dblclick();
  const previews = canvas.locator("iframe.html-reading");
  await previews.first().contentFrame().getByRole("heading", { name: "Report preview" }).waitFor();
  await file.click({ button: "right" });
  await page.getByRole("menuitem", { name: "Open as previewer", exact: true }).click();
  await previews.nth(1).contentFrame().getByRole("heading", { name: "Report preview" }).waitFor();
  const views = await canvas.evaluate((node) =>
    window.canvasStates[node.dataset.sessionCanvas].panes.map((pane) => pane.view ?? "default"),
  );
  assert.deepEqual(views, ["text", "default", "preview"]);
}

export async function verifyContextMenuShell(page) {
  await page.addInitScript({ content: await readFile(bridge, "utf8") });
  await page.route("http://127.0.0.1:18426/**", (route) =>
    route.fulfill({
      contentType: "text/html",
      body:
        new URL(route.request().url()).pathname === "/shell"
          ? '<h1>Shell background</h1><iframe src="/front" style="width:900px;height:600px;border:0"></iframe>'
          : `<h1>Frontend menu</h1><input aria-label="Input"><div data-canvas-pane="owned"><iframe data-canvas-context-menu sandbox="allow-scripts" srcdoc="&lt;h2&gt;Preview menu&lt;/h2&gt;"></iframe></div>
        <iframe srcdoc="&lt;h2&gt;Unrelated frame&lt;/h2&gt;"></iframe>`,
    }),
  );
  await page.goto("http://127.0.0.1:18426/shell");
  const front = page.frame({ url: "http://127.0.0.1:18426/front" });
  await rightClickWithoutBrowserMenu(page, page.getByRole("heading", { name: "Shell background" }));
  await rightClickWithoutBrowserMenu(front, front.getByRole("heading", { name: "Frontend menu" }));
  await rightClickWithoutBrowserMenu(front, front.getByRole("textbox"));
  await front.evaluate(() => {
    window.menus = [];
    window.zooms = [];
    window.messageBarriers = 0;
    window.addEventListener("message", (event) => {
      if (event.data === "test-message-barrier") window.messageBarriers++;
    });
    window.addEventListener("contextmenu", (event) => {
      event.preventDefault();
      window.menus.push(
        event.target.closest("[data-canvas-pane]")?.dataset.canvasPane ?? "frontend",
      );
    });
    window.addEventListener("totex:zoom", (event) => window.zooms.push(event.detail));
  });
  await front.getByRole("heading", { name: "Frontend menu" }).click({ button: "right" });
  await front
    .frameLocator("iframe[data-canvas-context-menu]")
    .getByRole("heading")
    .click({ button: "right" });
  assert.deepEqual(await front.evaluate(() => window.menus), ["frontend"]);
  await front.frameLocator("iframe[data-canvas-context-menu]").getByRole("heading").click();
  await page.keyboard.press("Control+=");
  await front.waitForFunction(() => window.zooms.length === 1);
  assert.deepEqual(await front.evaluate(() => window.zooms), [1]);
  await front
    .frameLocator("iframe:not([data-canvas-context-menu])")
    .getByRole("heading")
    .click({ button: "right" });
  assert.deepEqual(await front.evaluate(() => window.menus), ["frontend"]);
  const unrelated = await (
    await front.locator("iframe:not([data-canvas-context-menu])").elementHandle()
  ).contentFrame();
  await rightClickWithoutBrowserMenu(unrelated, unrelated.getByRole("heading"));
  await unrelated.evaluate(() => {
    parent.postMessage({ type: "totex:frame-zoom", step: 1 }, "*");
    parent.postMessage("test-message-barrier", "*");
  });
  await front.waitForFunction(() => window.messageBarriers === 1);
  assert.deepEqual(await front.evaluate(() => window.zooms), [1]);
  const preview = await (
    await front.locator("iframe[data-canvas-context-menu]").elementHandle()
  ).contentFrame();
  await preview.evaluate(() => {
    parent.postMessage({ type: "totex:frame-zoom", step: 1 }, "*");
    parent.postMessage({ type: "totex:frame-zoom", step: NaN }, "*");
    parent.postMessage({ type: "totex:frame-zoom", step: Infinity }, "*");
    parent.postMessage("test-message-barrier", "*");
  });
  await front.waitForFunction(() => window.messageBarriers === 2);
  assert.deepEqual(await front.evaluate(() => window.zooms), [1]);
  await front.locator("[data-canvas-pane]").evaluate((pane) => {
    pane.inert = true;
  });
  await preview.evaluate(() => {
    parent.postMessage({ type: "totex:frame-zoom", step: 1 }, "*");
    parent.postMessage("test-message-barrier", "*");
  });
  await front.waitForFunction(() => window.messageBarriers === 3);
  assert.deepEqual(await front.evaluate(() => window.zooms), [1]);
  return { frontendHandlersPreserved: true, zoomPreserved: true, unrelatedFramesIgnored: true };
}
