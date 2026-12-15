import assert from "node:assert/strict";
import { installCanvasNative } from "./fixtures/canvas-native.mjs";

export async function verifyCanvasFolderChoices(page, base = "http://127.0.0.1:18426") {
  const wsl = "\\\\wsl.localhost\\Ubuntu-24.04\\home\\a\\project";
  const paths = [wsl, "\\\\wsl$\\Debian", "C:\\work\\app", "ssh://box/home/a"];
  await installCanvasNative(page);
  await page.addInitScript((paths) => {
    if (window.top !== window) return;
    const invoke = window.__TAURI_INTERNALS__.invoke;
    window.__TAURI_INTERNALS__.invoke = (cmd, args) => {
      if (cmd === "persistent_get" && args.name === "totex.relaunch")
        return Promise.resolve({
          values: {
            "canvas.tabs": paths.map((cwd) => ({ id: cwd, cwd, branch: "main", folder: true })),
            "canvas.active": paths[0],
          },
        });
      return invoke(cmd, args);
    };
  }, paths);
  await page.goto(`${base}/tests/fixtures/pages.html?canvas&onlyterminals&no-sessions&carried`);
  await page.getByRole("tab").nth(3).waitFor();
  const chooser = page.getByRole("menu", { name: "New canvas", exact: true });
  const open = async () => {
    await page.locator("main").focus();
    await page.keyboard.down("Control");
    await page.keyboard.down("Shift");
    await chooser.waitFor();
  };
  const close = async () => {
    await page.keyboard.up("Shift");
    await page.keyboard.up("Control");
    await chooser.waitFor({ state: "hidden" });
  };
  const choice = chooser.getByRole("menuitem", { name: "/home/a/project", exact: true });
  const circle = choice.getByRole("button");
  const waitForCircle = (on) =>
    page.waitForFunction(
      (on) =>
        document
          .querySelector('[role="menuitem"][aria-label="/home/a/project"] button')
          ?.getAttribute("aria-pressed") === String(on),
      on,
    );
  await open();
  assert.deepEqual(await chooser.getByRole("menuitem").allTextContents(), [
    "/home/a/project",
    "/",
    "C:/work/app",
    "ssh://box/home/a",
    "/tmp",
  ]);
  assert.equal(await choice.getAttribute("title"), "//wsl.localhost/Ubuntu-24.04/home/a/project");
  assert.equal(await circle.getAttribute("aria-pressed"), "false");
  await circle.click();
  await waitForCircle(true);
  assert.equal(await page.getByRole("tab").count(), 4, "Pinning does not open a canvas");
  await close();
  const registered = await page.evaluate(
    async (path) =>
      (await window.pageSnapshot()).values["folders.panes"].filter((pane) =>
        pane.graphed.includes(path),
      ),
    wsl,
  );
  assert.equal(registered.length, 1);
  const sidebarCircle = page
    .locator(`[data-folder-pane="${registered[0].id}"]`)
    .getByRole("button", { name: "Open as a folder", exact: true });
  assert.equal(await sidebarCircle.getAttribute("aria-pressed"), "true");
  await sidebarCircle.click();
  await open();
  assert.equal(
    await circle.getAttribute("aria-pressed"),
    "false",
    "Sidebar and chooser share registration",
  );
  await circle.focus();
  await page.keyboard.press("Enter");
  await waitForCircle(true);
  await page.keyboard.press("Space");
  await waitForCircle(false);
  await page.keyboard.press("Space");
  await waitForCircle(true);
  assert.equal(await page.getByRole("tab").count(), 4);
  await close();
  await page
    .getByRole("button", { name: `Close canvas ${wsl.replaceAll("\\", "/")}`, exact: true })
    .click();
  await page.waitForFunction(() => document.querySelectorAll('[role="tab"]').length === 3);
  await open();
  await choice.waitFor();
  await circle.click();
  await choice.waitFor({ state: "detached" });
  assert.equal(await sidebarCircle.getAttribute("aria-pressed"), "false");
  await close();
  assert.equal(
    await page.evaluate(() => window.pageCalls.some(({ cmd }) => cmd === "pty_close")),
    false,
  );
  await page.getByRole("button", { name: "New canvas", exact: true }).click();
  await page.getByRole("menuitem", { name: "/", exact: true }).click();
  await page.waitForFunction(() => window.pageCalls.some(({ cmd }) => cmd === "pty_open"));
  assert.equal(
    await page.evaluate(() => window.pageCalls.find(({ cmd }) => cmd === "pty_open").args.cwd),
    paths[1],
    "Creating a canvas keeps the original WSL path",
  );
  return {
    wslPaths: true,
    originalPath: true,
    sharedMarks: true,
    noCanvasOnToggle: true,
    keyboardToggle: true,
    unpin: true,
  };
}

export async function verifyCanvasFolderShortcut(page, base = "http://127.0.0.1:18426") {
  await installCanvasNative(page);
  await page.goto(`${base}/tests/fixtures/pages.html?canvas&grouped&onlyterminals`);
  const terminal = page.locator('[data-terminal-shown="true"] .xterm-helper-textarea');
  const chooser = page.getByRole("menu", { name: "New canvas", exact: true });
  await terminal.focus();
  await page.keyboard.down("Control");
  await page.keyboard.down("Shift");
  await chooser.waitFor();
  assert.equal(await terminal.evaluate((element) => element === document.activeElement), true);
  assert.equal(await chooser.locator(".Mui-selected").innerText(), "/tmp");
  for (const [key, folder] of [
    ["ArrowDown", "/elsewhere"],
    ["ArrowUp", "/tmp"],
  ]) {
    await page.keyboard.press(key);
    assert.equal(await chooser.locator(".Mui-selected").innerText(), folder);
    assert.equal(await page.evaluate(() => document.activeElement?.textContent), folder);
  }
  await page.keyboard.press("ArrowDown");
  await page.keyboard.down("Enter");
  await page.keyboard.down("Enter");
  await page.keyboard.up("Enter");
  await page.keyboard.up("Shift");
  await page.keyboard.up("Control");
  await chooser.waitFor({ state: "hidden" });
  await page.locator(".canvas-tab").nth(3).waitFor();
  assert.equal(await page.locator(".canvas-tab").count(), 4);
  assert.equal(
    await page.locator('.canvas-tab[data-active] [role="tab"]').getAttribute("title"),
    "/elsewhere",
  );
  const opened = await page.evaluate(() =>
    window.pageCalls.filter(({ cmd }) => cmd === "pty_open"),
  );
  assert.equal(opened.length, 1);
  assert.equal(opened[0].args.cwd, "/elsewhere");

  // Either modifier order works, and releasing a modifier cancels without creating anything.
  await terminal.focus();
  await page.keyboard.down("Shift");
  await page.keyboard.down("Control");
  await chooser.waitFor();
  assert.equal(await chooser.locator(".Mui-selected").innerText(), "/elsewhere");
  await page.keyboard.press("ArrowUp");
  await page.keyboard.up("Control");
  await page.keyboard.up("Shift");
  await chooser.waitFor({ state: "hidden" });
  assert.equal(await terminal.evaluate((element) => element === document.activeElement), true);
  assert.equal(await page.locator(".canvas-tab").count(), 4);

  await page.keyboard.down("Control");
  await page.keyboard.down("Shift");
  await chooser.waitFor();
  await page.keyboard.press("ArrowUp");
  await page.keyboard.press("Escape");
  await chooser.waitFor({ state: "hidden" });
  assert.equal(await terminal.evaluate((element) => element === document.activeElement), true);
  await page.keyboard.up("Shift");
  await page.keyboard.up("Control");

  // A clipboard chord still reaches the original terminal before folder navigation starts.
  await page.evaluate(() => {
    window.pageClipboard = "canvas-shortcut-paste";
  });
  await page.keyboard.press("Control+Shift+V");
  await page.waitForFunction(() =>
    window.pageCalls.some(
      ({ cmd, args }) => cmd === "pty_write" && args.data.includes("canvas-shortcut-paste"),
    ),
  );
  await chooser.waitFor({ state: "hidden" });
  assert.equal(await page.locator(".canvas-tab").count(), 4);

  await page.keyboard.down("Control");
  await page.keyboard.down("Shift");
  await chooser.waitFor();
  await page.evaluate(() => window.dispatchEvent(new Event("blur")));
  await chooser.waitFor({ state: "hidden" });
  await page.keyboard.up("Shift");
  await page.keyboard.up("Control");

  await page.evaluate(() => {
    const input = document.createElement("input");
    input.value = "keep word selection";
    document.body.append(input);
    input.focus();
  });
  await page.keyboard.press("Control+Shift+ArrowLeft");
  assert.equal(await chooser.count(), 0);
  assert.equal(await page.evaluate(() => document.activeElement?.tagName), "INPUT");
  await page.keyboard.press("Control+a");
  assert.equal(
    await page.evaluate(
      () => document.activeElement.selectionEnd - document.activeElement.selectionStart,
    ),
    "keep word selection".length,
  );
  await terminal.focus();
  await page.keyboard.down("Control");
  await page.keyboard.down("Shift");
  await chooser.waitFor();
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("a");
  await page.keyboard.up("Shift");
  await page.keyboard.up("Control");
  await page.waitForFunction(() => document.querySelectorAll(".canvas-tab").length === 5);
  assert.equal(
    await page.locator('.canvas-tab[data-active] [role="tab"]').getAttribute("title"),
    "/tmp",
    "Ctrl+Shift+A creates a canvas in the offered folder",
  );
  return {
    folderArrows: true,
    createsSeparateCanvas: true,
    cancelRestoresFocus: true,
    clipboardPreserved: true,
    editorSelectionPreserved: true,
  };
}

export async function verifyCanvasTabLabels(page, base = "http://127.0.0.1:18426") {
  await installCanvasNative(page);
  await page.addInitScript(() => {
    if (window.top !== window) return;
    const invoke = window.__TAURI_INTERNALS__.invoke;
    window.__TAURI_INTERNALS__.invoke = (cmd, args) => {
      if (cmd === "persistent_get" && args.name === "totex.relaunch")
        return Promise.resolve({
          values: {
            "canvas.tabs": ["/work/team/app", "/home/team/app", "/work/docs"].map((cwd) => ({
              id: cwd,
              cwd,
              branch: "main",
              folder: true,
            })),
            "canvas.active": "/work/team/app",
          },
        });
      return invoke(cmd, args);
    };
  });
  await page.goto(`${base}/tests/fixtures/pages.html?canvas&onlyterminals&no-sessions&carried`);
  const labels = page.getByRole("tab");
  await labels.nth(2).waitFor();
  assert.deepEqual(await labels.allTextContents(), ["work/team/app", "home/team/app", "docs"]);
  assert.equal(await labels.first().getAttribute("title"), "/work/team/app");
  await page.getByRole("tab", { name: "/home/team/app", exact: true }).click();
  assert.equal(await labels.nth(1).getAttribute("aria-selected"), "true");
  await page.getByRole("button", { name: "Close canvas /home/team/app", exact: true }).click();
  await page.waitForFunction(
    () => document.querySelectorAll('.canvas-header [role="tab"]').length === 2,
  );
  assert.deepEqual(await labels.allTextContents(), ["app", "docs"]);
  await page.getByRole("button", { name: "New canvas", exact: true }).click();
  await page.getByRole("menuitem", { name: "/work/team/app", exact: true }).click();
  await labels.nth(2).waitFor();
  assert.deepEqual(await labels.allTextContents(), ["app", "docs", "app"]);
  return { shortestDistinctPaths: true, duplicateFolderNames: true, fullPathOnHover: true };
}

export async function verifyDesktopCanvasClose(page, base = "http://127.0.0.1:18426") {
  await installCanvasNative(page);
  await page.addInitScript(() => {
    window.isTauri = true;
  });
  await page.goto(`${base}/tests/fixtures/pages.html?canvas&grouped&onlyterminals`);
  const tabs = page.getByRole("tab");
  await tabs.nth(2).waitFor();
  await tabs.nth(1).click();
  const close = () => page.evaluate(() => window.pageEmit("canvas:close-shortcut", null));
  await page.evaluate(() => {
    const dialog = document.createElement("dialog");
    dialog.setAttribute("role", "dialog");
    document.body.append(dialog);
    dialog.showModal();
  });
  await close();
  await page.evaluate(() => document.querySelector("dialog[open]").remove());
  assert.equal(await tabs.count(), 3);
  assert.equal(
    await page.evaluate(() => window.pageCalls.some(({ cmd }) => cmd === "pty_close")),
    false,
  );

  await page.keyboard.down("Control");
  await page.keyboard.down("Shift");
  await page.getByRole("menu", { name: "New canvas" }).waitFor();
  await close();
  await page.keyboard.up("Shift");
  await page.keyboard.up("Control");
  await page.waitForFunction(() => document.querySelectorAll(".canvas-tab").length === 2);
  assert.deepEqual(
    await page.evaluate(() =>
      window.pageCalls.filter(({ cmd }) => cmd === "pty_close").map(({ args }) => args.id),
    ),
    ["terminal-two"],
  );
  return { nativeClose: true, dialogProtected: true };
}

export async function verifyCanvasTabShortcuts(page, base = "http://127.0.0.1:18426") {
  await installCanvasNative(page);
  await page.goto(`${base}/tests/fixtures/pages.html?canvas&grouped&onlyterminals`);
  const terminal = page.locator('[data-terminal-shown="true"] .xterm-helper-textarea');
  const chooser = page.getByRole("menu", { name: "New canvas", exact: true });
  const canvas = page.locator("[data-session-canvas]:not([hidden])");
  await terminal.focus();
  await page.keyboard.down("Control");
  await page.keyboard.down("Shift");
  await chooser.waitFor();
  await page.keyboard.press("ArrowDown");
  for (const [key, id] of [
    ["ArrowRight", "terminal-two"],
    ["ArrowRight", "terminal-other"],
    ["ArrowRight", "terminal-one"],
    ["ArrowLeft", "terminal-other"],
  ]) {
    await page.keyboard.press(key);
    await page.locator(`[data-session-canvas="${id}"]:not([hidden])`).waitFor();
    assert.equal(await chooser.count(), 0);
  }
  await page.keyboard.up("Shift");
  await page.keyboard.up("Control");
  assert.equal(await terminal.evaluate((element) => element === document.activeElement), true);

  await page.keyboard.press("Control+a");
  await page.waitForFunction(
    () => document.querySelectorAll(".canvas-tab[data-active] [aria-pressed]").length === 2,
  );
  const member = await page.locator('[data-terminal-shown="true"]').getAttribute("data-terminal");
  assert.equal(await canvas.getAttribute("data-session-canvas"), "terminal-other");

  await page.evaluate(() => {
    window.pageCloseRefused = true;
  });
  await page.keyboard.press("Control+Shift+x");
  await page.getByRole("alert").waitFor();
  assert.equal(await page.locator(".canvas-tab").count(), 3);
  assert.equal(await canvas.getAttribute("data-session-canvas"), "terminal-other");
  assert.equal(
    await page.evaluate(() => window.pageCalls.some(({ cmd }) => cmd === "canvas_close")),
    false,
  );
  await page.evaluate(() => {
    window.pageCloseRefused = false;
    window.pageCalls = [];
  });
  await page.keyboard.down("Control");
  await page.keyboard.down("Shift");
  await page.keyboard.down("x");
  await page.keyboard.down("x");
  await page.keyboard.up("x");
  await page.keyboard.up("Shift");
  await page.keyboard.up("Control");
  await page.waitForFunction(() => document.querySelectorAll(".canvas-tab").length === 2);
  assert.deepEqual(
    await page.evaluate(() =>
      window.pageCalls
        .filter(({ cmd }) => cmd === "pty_close")
        .map(({ args }) => args.id)
        .sort(),
    ),
    ["terminal-other", member].sort(),
    "Closing a canvas ends all its terminals and no others, even while X repeats",
  );
  assert.equal(await canvas.getAttribute("data-session-canvas"), "terminal-two");
  assert.equal(await terminal.evaluate((element) => element === document.activeElement), true);

  await page.keyboard.down("Control");
  await page.keyboard.down("Shift");
  await page.keyboard.down("a");
  await page.keyboard.down("a");
  await page.keyboard.up("a");
  await page.keyboard.up("Shift");
  await page.keyboard.up("Control");
  await page.waitForFunction(() => document.querySelectorAll(".canvas-tab").length === 3);
  assert.equal(
    await page.locator('.canvas-tab[data-active] [role="tab"]').getAttribute("title"),
    "/tmp",
  );
  assert.notEqual(await canvas.getAttribute("data-session-canvas"), "terminal-two");
  assert.equal(await canvas.locator("[data-canvas-pane]").count(), 0);
  assert.equal(
    await page.evaluate(() => window.pageCalls.filter(({ cmd }) => cmd === "pty_open").length),
    1,
  );
  // The new canvas and terminal-two share a folder, but only the active canvas should close.
  await page.keyboard.press("Control+ArrowLeft");
  await page.locator('[data-session-canvas="terminal-two"]:not([hidden])').waitFor();
  await page.keyboard.press("Control+a");
  await page.waitForFunction(
    () => document.querySelectorAll(".canvas-tab[data-active] [aria-pressed]").length === 2,
  );
  const secondMember = await page
    .locator('[data-terminal-shown="true"]')
    .getAttribute("data-terminal");
  const beforeClose = await page.evaluate(() => window.pageCalls.length);
  await page.keyboard.down("Control");
  await page.keyboard.down("Tab");
  await canvas.locator('[data-canvas-pane="worker-code"]:focus').waitFor();
  await page.keyboard.press("Shift+x");
  await page.keyboard.up("Tab");
  await page.keyboard.up("Control");
  await page.locator('[data-session-canvas="terminal-two"]').waitFor({ state: "detached" });
  assert.deepEqual(
    await page.evaluate(
      (start) =>
        window.pageCalls
          .slice(start)
          .filter(({ cmd }) => cmd === "pty_close")
          .map(({ args }) => args.id)
          .sort(),
      beforeClose,
    ),
    ["terminal-two", secondMember].sort(),
    "Ctrl+Shift+X closes the selected canvas and its terminals during pane selection",
  );
  assert.equal(await page.locator(".canvas-tab").count(), 2);
  assert.equal(
    await page.evaluate(() => window.pageCalls.some(({ cmd }) => cmd === "pty_write")),
    false,
  );
  return {
    canvasArrows: true,
    wrapping: true,
    closeAllTerminals: true,
    failedCloseRetained: true,
    createCanvas: true,
    repeatsIgnored: true,
  };
}

export async function verifyCanvasTabs(page, base = "http://127.0.0.1:18426") {
  await installCanvasNative(page);
  await page.goto(`${base}/tests/fixtures/pages.html?canvas&grouped&onlyterminals&terminal-resize`);
  await page.locator(".canvas-tab").nth(2).waitFor();
  const first = page.locator('[data-session-canvas="terminal-one"]');
  await first.locator('[data-canvas-pane="live"]').waitFor();
  const initial = await page.evaluate(() => window.canvasStates["terminal-one"]);
  await first
    .frameLocator(".canvas-frame")
    .frameLocator("iframe")
    .getByRole("button", { name: "Count 0", exact: true })
    .waitFor();
  const frame = page.frame({ url: "http://127.0.0.1:18424/live" });
  await frame.waitForFunction(() => window.canvasFixtureMount);
  const mount = await frame.evaluate(() => window.canvasFixtureMount);
  const tab = page.locator(".canvas-tab").first();
  await page.mouse.move(0, 400);
  const actions = tab.locator(".canvas-add-terminal, .canvas-tab-close");
  const opacity = () =>
    actions.evaluateAll((buttons) => buttons.map((button) => getComputedStyle(button).opacity));
  assert.deepEqual(await opacity(), ["0", "0"]);
  await tab.hover();
  assert.deepEqual(await opacity(), ["1", "1"]);
  await page.mouse.move(0, 400);
  await tab.getByRole("tab").focus();
  assert.deepEqual(await opacity(), ["1", "1"], "Keyboard focus reveals the controls too");
  await tab.getByRole("button", { name: "New terminal", exact: true }).click();
  await page.waitForFunction(
    () =>
      document.querySelectorAll(".canvas-tab:first-child .canvas-tab-terminals button").length ===
      3,
  );
  assert.equal(
    await tab.evaluate((tab) => {
      const header = tab.closest(".canvas-header").getBoundingClientRect();
      const label = tab.querySelector('[role="tab"]').getBoundingClientRect();
      const terminal = tab.querySelector(".canvas-tab-terminals button").getBoundingClientRect();
      return (
        label.width > 0 &&
        label.right <= terminal.left &&
        label.top >= header.top &&
        label.bottom < header.bottom &&
        Math.abs(label.top + label.height / 2 - terminal.top - terminal.height / 2) < 1
      );
    }),
    true,
    "The folder name precedes terminal numbers on one row inside the header",
  );
  const member = await page.locator('[data-terminal-shown="true"]').getAttribute("data-terminal");
  assert.notEqual(member, "terminal-one");
  assert.equal(await page.locator("[data-session-canvas]").count(), 3);
  assert.equal(await first.isVisible(), true);
  assert.deepEqual(await page.evaluate(() => window.canvasStates["terminal-one"]), initial);
  assert.equal(await frame.evaluate(() => window.canvasFixtureMount), mount);
  const meta = await page.evaluate(
    (member) =>
      JSON.parse(
        window.pageCalls.find(({ cmd, args }) => cmd === "pty_open" && args.id === member).args
          .meta,
      ),
    member,
  );
  assert.equal(meta.canvas, "terminal-one");
  await page.locator('[data-terminal-shown="true"] .xterm-helper-textarea').focus();
  await page.keyboard.press("Control+ArrowUp");
  assert.equal(
    await page.locator('[data-terminal-shown="true"]').getAttribute("data-terminal"),
    "terminal-two",
  );
  await page.keyboard.press("Control+ArrowDown");
  assert.equal(
    await page.locator('[data-terminal-shown="true"]').getAttribute("data-terminal"),
    member,
  );
  await page.keyboard.press("Control+ArrowRight");
  await page.locator('[data-session-canvas="terminal-two"]').waitFor({ state: "visible" });
  await page.keyboard.press("Control+ArrowLeft");
  await first.waitFor({ state: "visible" });
  assert.equal(
    await page.locator('[data-terminal-shown="true"]').getAttribute("data-terminal"),
    member,
  );
  assert.equal(await frame.evaluate(() => window.canvasFixtureMount), mount);
  await page.getByRole("button", { name: "New canvas", exact: true }).click();
  await page.getByRole("menuitem", { name: "/tmp", exact: true }).click();
  await page.waitForFunction(() => document.querySelectorAll(".canvas-tab").length === 4);
  const duplicate = page.locator(".canvas-tab").last();
  assert.equal(await duplicate.getByRole("tab").innerText(), "tmp");
  const duplicateId = await page
    .locator("[data-session-canvas]:not([hidden])")
    .getAttribute("data-session-canvas");
  assert.notEqual(duplicateId, "terminal-one");
  assert.equal(
    await page.locator("[data-session-canvas]:not([hidden]) [data-canvas-pane]").count(),
    0,
  );
  await page.locator('[data-terminal-shown="true"] .xterm-helper-textarea').focus();
  await page.keyboard.press("Control+x");
  await page.waitForFunction(
    () =>
      document.querySelectorAll(".canvas-tab:last-child .canvas-tab-terminals button").length === 1,
  );
  assert.equal(
    await page.locator("[data-session-canvas]:not([hidden])").getAttribute("data-session-canvas"),
    duplicateId,
  );
  assert.equal(await page.locator('[data-terminal-shown="true"]').count(), 0);
  // Empty header space accepts sidebar file drags even after the last terminal closes.
  await page.locator(".canvas-header-space").evaluate(async (element) => {
    const transfer = new DataTransfer();
    window.pageFileDrag(transfer, [{ path: "/tmp/note.txt", isDir: false }]);
    const rect = element.getBoundingClientRect();
    element.dispatchEvent(
      new DragEvent("drop", {
        bubbles: true,
        cancelable: true,
        dataTransfer: transfer,
        clientX: rect.left + 5,
        clientY: rect.top + 10,
      }),
    );
  });
  await page.locator(`[data-session-canvas="${duplicateId}"] [data-canvas-pane]`).waitFor();
  await duplicate.getByRole("tab").focus();
  await page.keyboard.press("Control+a");
  await page.locator('[data-terminal-shown="true"] .xterm-helper-textarea').waitFor();
  assert.equal(
    await page.locator("[data-session-canvas]:not([hidden])").getAttribute("data-session-canvas"),
    duplicateId,
  );
  assert.equal(
    await page.locator(`[data-session-canvas="${duplicateId}"] [data-canvas-pane]`).count(),
    1,
  );
  const draft = page
    .locator(`[data-session-canvas="${duplicateId}"]`)
    .getByRole("textbox", { name: "note.txt", exact: true });
  await page.evaluate(() => {
    window.pageWriteRefused = true;
  });
  await draft.fill("Shared draft survives failed tab close");
  await page.keyboard.press("Control+Shift+x");
  await page.locator(".canvas-error").waitFor();
  assert.equal(await duplicate.count(), 1);
  assert.equal(await draft.textContent(), "Shared draft survives failed tab close");
  await draft.focus();
  await page.keyboard.press("Shift+F10");
  await page.getByRole("menuitem", { name: "Expand", exact: true }).click();
  await page.getByRole("dialog", { name: "note.txt", exact: true }).waitFor();
  await page.evaluate(() => {
    window.pageWriteRefused = false;
  });
  await draft.focus();
  await page.keyboard.press("Control+Shift+x");
  await page.waitForFunction(() => document.querySelectorAll(".canvas-tab").length === 3);
  assert.equal(await page.locator(`[data-session-canvas="${duplicateId}"]`).count(), 0);
  assert.deepEqual(await page.evaluate(() => window.canvasStates["terminal-one"]), initial);
  return {
    sharedCanvas: true,
    independentTabs: true,
    navigation: true,
    emptyCanvasDrop: true,
    retainedFrame: true,
  };
}

export async function verifyGlobalTerminalNavigation(page, base = "http://127.0.0.1:18426") {
  await installCanvasNative(page);
  await page.goto(`${base}/tests/fixtures/pages.html?canvas&grouped&onlyterminals&terminal-resize`);
  const buttons = page.locator(".canvas-tab-terminals [aria-pressed]");
  const first = page.locator(".canvas-tab").first();
  const shown = page.locator('[data-terminal-shown="true"]');
  await buttons.nth(2).waitFor();
  const assertNumbers = async () => {
    const labels = await buttons.allTextContents();
    assert.deepEqual(
      labels,
      labels.map((_, index) => String(index + 1)),
    );
  };
  const select = async (number) => {
    await shown.locator(".xterm-helper-textarea").focus();
    await page.keyboard.down("Control");
    for (const digit of String(number)) await page.keyboard.press(digit);
    await page.keyboard.up("Control");
    await page.waitForFunction(
      (number) =>
        document.querySelector('.canvas-tab-terminals [aria-pressed="true"]')?.textContent ===
        String(number),
      number,
    );
  };
  await assertNumbers();
  const singleWidth = (await first.boundingBox()).width;
  await first.getByRole("button", { name: "New terminal", exact: true }).click();
  assert.ok((await first.boundingBox()).width > singleWidth, "Adding a terminal widens its tab");
  const added = await shown.getAttribute("data-terminal");
  const order = ["terminal-one", added, "terminal-two", "terminal-other"];
  await assertNumbers();
  await select(1);
  for (const key of ["ArrowUp", "ArrowDown"]) {
    for (let step = 1; step <= order.length; step++) {
      await page.keyboard.press(`Control+${key}`);
      const index = key === "ArrowUp" ? step % order.length : (order.length - step) % order.length;
      await page.locator(`[data-terminal="${order[index]}"][data-terminal-shown="true"]`).waitFor();
      assert.equal(await buttons.nth(index).getAttribute("aria-pressed"), "true");
    }
  }
  await select(3);
  assert.equal(await shown.getAttribute("data-terminal"), "terminal-two");
  await page.getByRole("button", { name: "New canvas", exact: true }).click();
  await page.getByRole("menuitem", { name: "/tmp", exact: true }).click();
  await page.waitForFunction(() => document.querySelectorAll(".canvas-tab").length === 4);
  const duplicate = page.locator(".canvas-tab").last();
  const duplicateId = await shown.getAttribute("data-terminal");
  await assertNumbers();
  await select(5);
  assert.equal(
    await shown.getAttribute("data-terminal"),
    duplicateId,
    "A separate canvas of the same folder keeps its own number",
  );
  await page.keyboard.press("Control+x");
  await shown.waitFor({ state: "detached" });
  await duplicate.getByRole("tab").focus();
  await page.keyboard.press("Control+ArrowDown");
  await page.locator('[data-terminal="terminal-other"][data-terminal-shown="true"]').waitFor();
  await duplicate.getByRole("tab").click();
  await page.keyboard.press("Control+ArrowUp");
  await page.locator('[data-terminal="terminal-one"][data-terminal-shown="true"]').waitFor();

  while ((await buttons.count()) < 12) {
    const count = await buttons.count();
    await first.getByRole("button", { name: "New terminal", exact: true }).click();
    await buttons.nth(count).waitFor();
  }
  await assertNumbers();
  const wide = (await first.boundingBox()).width;
  assert.equal(
    await first.getByRole("toolbar").evaluate((bar) => bar.scrollWidth === bar.clientWidth),
    true,
    "All terminal buttons fit without scrolling inside the tab",
  );
  await select(10);
  await select(12);
  assert.equal(await shown.getAttribute("data-terminal"), "terminal-other");
  await select(1);
  await select(2);
  const selected = await shown.getAttribute("data-terminal");
  await page.keyboard.press("Control+0");
  assert.equal(
    await shown.getAttribute("data-terminal"),
    selected,
    "Ctrl+0 alone remains zoom reset",
  );
  await page.keyboard.press("Control+x");
  await page.waitForFunction(
    () => document.querySelectorAll(".canvas-tab-terminals [aria-pressed]").length === 11,
  );
  assert.ok((await first.boundingBox()).width < wide, "Closing a terminal shortens its tab");
  await assertNumbers();
  return {
    sequentialNumbers: true,
    crossCanvasArrows: true,
    numericSelection: true,
    duplicateFolders: true,
    emptyCanvas: true,
    multiDigit: true,
    renumberAfterClose: true,
  };
}

export async function verifyCanvasTabRestore(page, base = "http://127.0.0.1:18426") {
  await installCanvasNative(page);
  await page.addInitScript(() => {
    if (window.top !== window) return;
    window.canvasStates["/tmp cli 120"] = {
      id: "/tmp cli 120",
      revision: 1,
      panes: [{ id: "kept", kind: "code", text: "Kept canvas" }],
    };
    const invoke = window.__TAURI_INTERNALS__.invoke;
    window.__TAURI_INTERNALS__.invoke = (cmd, args) => {
      if (cmd === "persistent_get" && args.name === "totex.relaunch")
        return Promise.resolve({
          values: {
            "canvas.tabs": [{ id: "/tmp cli 120", cwd: "/tmp", branch: "main", folder: true }],
            "canvas.active": "/tmp cli 120",
          },
        });
      return invoke(cmd, args);
    };
  });
  await page.goto(`${base}/tests/fixtures/pages.html?canvas&onlyterminals&no-sessions&carried`);
  await page.getByText("Kept canvas", { exact: true }).waitFor();
  assert.equal(await page.locator(".canvas-tab").count(), 1);
  await page.getByRole("button", { name: "New terminal", exact: true }).click();
  await page.locator('[data-terminal-shown="true"]').waitFor();
  const id = await page.locator('[data-terminal-shown="true"]').getAttribute("data-terminal");
  assert.ok(
    Number(id.split(" cli ").at(-1)) > 120,
    "Closed canvas IDs remain reserved after restart",
  );
  assert.equal(
    await page.locator("[data-session-canvas]:not([hidden])").getAttribute("data-session-canvas"),
    "/tmp cli 120",
  );
  assert.equal(await page.getByText("Kept canvas", { exact: true }).count(), 1);
  return { emptyTabRestored: true, contentRetained: true, idsReserved: true };
}
