import assert from "node:assert/strict";
import { installCanvasNative } from "./fixtures/canvas-native.mjs";

/** Production builds on 18422 and 18423; native IPC is mocked, React and xterm are real. */
export async function verifyShell(
  page,
  base = "http://127.0.0.1:18422",
  nextBase = "http://127.0.0.1:18423",
) {
  const check = (value, message) => {
    if (!value) throw new Error(message);
  };
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.addInitScript(() => {
    localStorage.setItem("totex.language", "en");
    if (window.parent !== window) {
      // WebView2 installs these read-only globals in every frame. Frontend
      // callbacks must still use the shell's registry, not these local ones.
      Object.defineProperty(window, "__TAURI_INTERNALS__", { value: Object.freeze({}) });
      Object.defineProperty(window, "__TAURI_EVENT_PLUGIN_INTERNALS__", {
        value: Object.freeze({}),
      });
      return;
    }
    const sessions = [1, 2, 3].map((number) => ({
      id: `/tmp cli ${number}`,
      cwd: "/tmp",
      branch: "main",
    }));
    const callbacks = new Map();
    const running = new Set(sessions.map((session) => session.id));
    const canvases = new Map([
      [
        sessions[0].id,
        {
          id: sessions[0].id,
          revision: 1,
          panes: [{ id: "other-evidence", kind: "code", text: "Evidence for terminal one" }],
        },
      ],
      [
        sessions[1].id,
        {
          id: sessions[1].id,
          revision: 1,
          panes: [{ id: "evidence", kind: "code", text: "Evidence for terminal two" }],
        },
      ],
    ]);
    const listeners = new Map();
    let serial = 0;
    let shell;
    // Seed a realistic running window, then let subsequent fronts receive the actual handoff.
    Object.defineProperty(window, "__TOTEX_SHELL__", {
      get: () => shell,
      set(value) {
        const connect = value.connect;
        value.connect = (source) => {
          const connection = connect(source);
          connection.snapshot ??= {
            schema: 1,
            values: {
              "window.foldersOpen": true,
              "sessions.list": sessions,
              "sessions.showing": sessions[1].id,
              "sessions.paged": [sessions[0].id, sessions[2].id],
              "sessions.active": sessions[1].id,
              "files.open": [{ id: 1, path: "/tmp/note.txt", at: null }],
              "window.settings": 1,
            },
          };
          return connection;
        };
        shell = value;
      },
    });
    window.calls = [];
    let confirmedVersion = "99.0.0";
    let fileText = "saved text";
    window.savedFileText = () => fileText;
    window.fileWriteRefused = true;
    window.listenerCount = () => listeners.size;
    window.__TAURI_INTERNALS__ = {
      transformCallback(callback) {
        callbacks.set(++serial, callback);
        return serial;
      },
      unregisterCallback(id) {
        callbacks.delete(id);
      },
      async invoke(cmd, args) {
        window.calls.push({ cmd, args });
        if (cmd === "mcp_setup")
          return {
            commands: {
              codex:
                "codex plugin marketplace add sasaki-s-sci/totex && codex plugin add totex@totex",
              claude: "claude plugin install totex --marketplace sasaki-s-sci/totex",
              opencode: 'opencode plugin add "github:sasaki-s-sci/totex#main::path:plugins/totex"',
            },
            environment: "Linux",
          };
        if (cmd === "plugin:event|listen") {
          listeners.set(++serial, args);
          return serial;
        }
        if (cmd === "plugin:event|unlisten") {
          listeners.delete(args.eventId);
          return;
        }
        if (cmd === "pty_sessions")
          return sessions.map((session) => ({
            ...session,
            rows: 24,
            cols: 80,
            meta: JSON.stringify({ branch: "main" }),
          }));
        if (cmd === "pty_open") {
          await new Promise((resolve) => setTimeout(resolve, 80));
          running.add(args.id);
          return;
        }
        if (cmd === "pty_attach")
          return running.has(args.id) ? { text: `Running ${args.id}\r\n`, upto: 0 } : null;
        if (cmd === "canvas_read") return structuredClone([...canvases.values()]);
        if (cmd === "canvas_open")
          return structuredClone(canvases.get(args.id) ?? { id: args.id, revision: 0, panes: [] });
        if (cmd === "canvas_close") {
          canvases.delete(args.id);
          return null;
        }
        if (cmd === "canvas_write") {
          const was = canvases.get(args.id) ?? { id: args.id, revision: 0, panes: [] };
          if (was.revision !== args.revision) throw new Error("Canvas revision changed");
          const next = {
            id: args.id,
            revision: was.revision + 1,
            panes: structuredClone(args.panes),
          };
          canvases.set(args.id, next);
          return structuredClone(next);
        }
        if (["list_roots", "describe_folders"].includes(cmd)) return [];
        if (cmd === "update_standing")
          return ["persistent", "ephemeral"].map((layer) => ({
            layer,
            at: layer === "persistent" ? "99.0.0" : confirmedVersion,
            can: true,
            picked: null,
            ephemeralContract: "test-runtime",
          }));
        if (cmd === "update_choices")
          return [
            { version: "99.0.1", ephemeralContract: "test-runtime", persistentAvailable: true },
          ];
        if (cmd === "app_settings_read")
          return {
            path: "/tmp/settings.json",
            text: JSON.stringify(args.initial),
            value: args.initial,
          };
        if (cmd === "read_file_head")
          return {
            path: args.path,
            name: "note.txt",
            text: fileText,
            size: fileText.length,
            truncated: false,
          };
        if (cmd === "stat_file") return { size: fileText.length, modifiedMs: 0 };
        if (cmd === "write_file") {
          if (window.fileWriteRefused) throw new Error("Write refused");
          fileText = args.text;
          return fileText.length;
        }
        if (cmd === "file_diff")
          return { standing: "unknown", patch: "", truncated: false, runs: [] };
        if (cmd === "confirm_front") {
          if (window.failConfirmation) throw new Error("Confirmation refused");
          if (args.version) confirmedVersion = args.version;
        }
        return null;
      },
    };
    // Tauri's actual metadata properties are non-enumerable.
    Object.defineProperty(window.__TAURI_INTERNALS__, "metadata", {
      value: {
        currentWindow: { label: "main" },
        currentWebview: { label: "main" },
      },
    });
    for (const key of Object.getOwnPropertyNames(window.__TAURI_INTERNALS__)) {
      Object.defineProperty(window.__TAURI_INTERNALS__, key, {
        writable: false,
        configurable: false,
        enumerable: false,
      });
    }
    window.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener() {} };
  });
  let candidate = false;
  let failedLoad = false;
  await page.route(`${base}/**`, async (route) => {
    const path = route.request().url().slice(base.length);
    const pathname = path.split("?")[0];
    if (
      !candidate ||
      !(
        pathname === "/front.html" ||
        pathname === "/ephemeral.json" ||
        pathname.startsWith("/assets/")
      )
    )
      return route.continue();
    if (failedLoad && pathname === "/front.html")
      return route.fulfill({
        contentType: "text/html",
        body: '<script src="/assets/fail-front.js"></script>',
      });
    if (pathname === "/assets/fail-front.js")
      return route.fulfill({
        contentType: "text/javascript",
        body: 'window.parent.__TOTEX_SHELL__.connect(window).failed(new Error("Startup failed"));',
      });
    const response = await page.request.get(`${nextBase}${path}`);
    if (!response.ok()) return route.continue();
    return route.fulfill({ response });
  });
  await page.goto(base);
  await page.waitForFunction(
    () => document.querySelector("iframe")?.style.visibility === "visible",
  );
  let front = page.frames().find((frame) => frame.parentFrame());
  await page.waitForFunction(
    () => window.calls.filter((call) => call.cmd === "pty_attach").length === 3,
  );
  check(
    await front.getByRole("button", { name: "patch 99.0.1", exact: true }).isEnabled(),
    "The new patch must be offered before confirmation",
  );
  await front
    .getByRole("complementary", { name: "Settings" })
    .getByRole("button", { name: "Close", exact: true })
    .click();
  await front.getByRole("complementary", { name: "Settings" }).waitFor({ state: "hidden" });
  const draft = front.getByRole("textbox", { name: "note.txt" });
  await draft.fill("unsaved words");
  await draft.focus();
  const canvas = '[data-session-canvas="/tmp cli 2"]';
  check(
    (await front.locator(`${canvas} [data-canvas-pane]`).count()) === 2,
    "The opened file must join the current terminal's existing evidence",
  );
  check((await front.locator("main .xterm").count()) === 0, "Canvas duplicated a terminal");
  await page.evaluate(() => {
    window.before = {
      document,
      frame: document.querySelector("iframe"),
      listeners: window.listenerCount(),
    };
  });
  const activate = () =>
    page.evaluate(() =>
      window.__TOTEX_SHELL__
        .connect(document.querySelector("iframe").contentWindow)
        .activate("99.0.1"),
    );
  candidate = true;
  failedLoad = true;
  let startupRefused = false;
  try {
    await activate();
  } catch {
    startupRefused = true;
  }
  check(startupRefused, "Failed startup was accepted");
  check(
    await page.evaluate(
      () => document.querySelector("iframe") === window.before.frame && !window.before.frame.inert,
    ),
    "Old frame was lost on startup failure",
  );
  failedLoad = false;
  // Failed confirmation must leave the original document, draft and sessions usable.
  await page.evaluate(() => {
    window.failConfirmation = true;
  });
  let refused = false;
  try {
    await activate();
  } catch {
    refused = true;
  }
  check(refused, "Failed confirmation was accepted");
  check(
    await page.evaluate(
      () => document.querySelector("iframe") === window.before.frame && !window.before.frame.inert,
    ),
    "Old frame was lost on failure",
  );
  check((await draft.innerText()) === "unsaved words", "Draft was lost on failure");
  check(
    (await front.locator(`${canvas} [data-canvas-pane="evidence"]`).innerText()).includes(
      "Evidence for terminal two",
    ),
    "Canvas evidence was lost on failure",
  );
  await page.evaluate(() => {
    window.failConfirmation = false;
  });
  await activate();
  await page.waitForFunction(
    () =>
      document.querySelectorAll("iframe").length === 1 &&
      document.querySelector("iframe") !== window.before.frame,
  );
  front = page.frames().find((frame) => frame.parentFrame());
  check(
    (await front.evaluate(() => document.documentElement.dataset.frontRevision)) === "next",
    "New executable frontend did not run",
  );
  check(
    (await front.getByRole("textbox", { name: "note.txt" }).innerText()) === "unsaved words",
    "Draft was not handed off",
  );
  check(
    (await front
      .locator('#cli-sidebar [data-terminal-shown="true"]')
      .getAttribute("data-terminal")) === "/tmp cli 2",
    "Selected terminal changed",
  );
  check((await front.locator(".xterm").count()) === 3, "A terminal disappeared or was duplicated");
  check(
    (await front.evaluate(() => document.activeElement?.getAttribute("aria-label"))) === "note.txt",
    "Draft focus was not restored",
  );
  check(
    (await front.locator(`${canvas}:not([hidden]) [data-canvas-pane]`).count()) === 2 &&
      (await front
        .locator('[data-session-canvas="/tmp cli 1"] [data-canvas-pane="other-evidence"]')
        .count()) === 1,
    "Terminal canvases changed during the handoff",
  );
  check(
    (await page.evaluate(() => window.savedFileText())) === "saved text",
    "The handoff must preserve an unsaved draft, not depend on autosave",
  );
  await front.getByRole("button", { name: "Settings", exact: true }).click();
  // The candidate reads the old committed version during startup, before the shell confirms it.
  await front.getByRole("button", { name: "patch", exact: true }).waitFor();
  check(
    await front.getByRole("button", { name: "patch", exact: true }).isDisabled(),
    "The activated frontend must stop offering the patch it just applied",
  );
  check(
    (await front.getByRole("button", { name: "patch", exact: true }).getAttribute("title")) ===
      "patch up to date",
    "Settings must reflect the confirmed patch version",
  );
  await front
    .getByRole("complementary", { name: "Settings" })
    .getByRole("button", { name: "Close", exact: true })
    .click();
  await front.getByRole("complementary", { name: "Settings" }).waitFor({ state: "hidden" });
  await front.getByRole("textbox", { name: "note.txt" }).focus();
  await front.evaluate(() => {
    window.terminalNodes = [...document.querySelectorAll(".xterm")];
  });
  await activate();
  check(
    await front.evaluate(() =>
      window.terminalNodes.every(
        (node, index) => node === document.querySelectorAll(".xterm")[index],
      ),
    ),
    "Compatible view update replaced terminal DOM",
  );
  const result = await page.evaluate(() => ({
    documentKept: document === window.before.document,
    listeners: window.listenerCount(),
    before: window.before.listeners,
    forbidden: window.calls.filter((call) =>
      ["pty_close", "pty_open", "update_restart"].includes(call.cmd),
    ),
  }));
  check(result.documentKept, "Shell document was replaced");
  check(result.listeners === result.before, "Native listeners leaked across swaps");
  check(result.forbidden.length === 0, "Swap restarted a process");
  check(errors.length === 0, `Browser errors: ${errors.join(", ")}`);
  // A newly opened session must reserve a fresh ID and await its actual startup.
  await front
    .locator('#cli-sidebar [data-terminal-shown="true"] .xterm-helper-textarea')
    .press("Control+a");
  await front.waitForFunction(() => document.querySelectorAll("#cli-sidebar .xterm").length === 4);
  await page.waitForFunction(() =>
    window.calls.some((call) => call.cmd === "pty_attach" && call.args.id === "/tmp cli 4"),
  );
  check(
    (await front.locator('#cli-sidebar [data-terminal="/tmp cli 4"]').count()) === 1,
    "New terminal reused a transferred ID or attached before startup",
  );
  check(
    (await front
      .locator('#cli-sidebar [data-terminal-shown="true"]')
      .getAttribute("data-terminal")) === "/tmp cli 4" &&
      (await front.locator(`${canvas}:not([hidden]) [data-canvas-pane]`).count()) === 2,
    "Ctrl+A must add the terminal to the active canvas without dropping its panes",
  );
  return { ...result, errors };
}

/** Start at the main window's Settings button and exercise the native updater through IPC. */
export async function verifySettingsUpdates(page, base = "http://127.0.0.1:18422") {
  await installCanvasNative(page);
  await page.addInitScript(() => {
    if (window !== window.top) return;
    const can = !location.search.includes("unsupported");
    const current = "1.2.3";
    const versions = [
      [current, "host-a", true],
      ["1.2.4", "host-a", true],
      ["1.3.0", "host-b", true],
      ["1.4.0", "other-platform", false],
    ].map(([version, ephemeralContract, persistentAvailable]) => ({
      version,
      ephemeralContract,
      persistentAvailable,
    }));
    const fixture = { offline: true, currentOnly: false, applyFails: true, pinFails: false };
    window.updateFixture = fixture;
    let picked = null;
    window.pageUpdate = async (cmd, args) => {
      if (cmd === "update_standing")
        return ["persistent", "ephemeral"].map((layer) => ({
          layer,
          at: current,
          can,
          picked,
          ephemeralContract: "host-a",
        }));
      if (cmd === "update_choices") {
        if (fixture.pauseCheck)
          await new Promise((resolve) => {
            window.continueUpdateCheck = resolve;
          });
        if (fixture.offline) throw new Error("Release listing is offline");
        return fixture.currentOnly ? [versions[0]] : versions;
      }
      if (cmd === "update_pick") {
        if (fixture.pinFails) throw new Error("Selection unavailable");
        picked = args.version;
      }
      if (cmd === "update_take") {
        if (fixture.applyFails) throw new Error("Download interrupted");
        return "taken";
      }
    };
  });
  const front = page.frameLocator('iframe[title="totex"]');
  const section = front.getByRole("region", { name: "Version", exact: true });
  const status = section.getByRole("status");
  const check = section.getByRole("button", { name: "Check for updates", exact: true });
  const picker = section.getByRole("combobox", { name: "Pin the version" });
  const list = front.getByRole("listbox", { name: "Pin the version" });
  const toggle = front.locator('[aria-controls="settings-panel"]');
  const requests = () =>
    page.evaluate(() => window.pageCalls.filter(({ cmd }) => cmd === "update_choices").length);
  const open = async (query) => {
    await page.goto(`${base}/?${query}`);
    await toggle.waitFor();
    assert.equal(await requests(), 0, "Startup does not fetch the release list");
    await toggle.click();
    await section.getByText("1.2.3", { exact: true }).first().waitFor();
  };
  const configure = (change) =>
    page.evaluate((values) => Object.assign(window.updateFixture, values), change);
  const choose = async (option) => {
    await picker.click();
    await front.getByRole("option", { name: option, exact: true }).click();
  };

  await open("unsupported");
  await status.filter({ hasText: "installer or package manager" }).waitFor();
  assert.equal(await check.count(), 0);
  assert.equal(await picker.count(), 0);
  assert.ok(
    await page.evaluate(() => !window.pageCalls.some(({ cmd }) => cmd === "update_choices")),
  );

  await open("installed");
  await status.filter({ hasText: "Couldn’t check for updates" }).waitFor();
  assert.equal(await requests(), 1);
  assert.equal(await check.count(), 0);
  assert.ok(await picker.isEnabled());
  await configure({ offline: false, currentOnly: true, pauseCheck: true });
  await picker.press("ArrowDown");
  await list.waitFor();
  await page.waitForFunction(() => Boolean(window.continueUpdateCheck));
  await page.keyboard.press("Escape");
  await picker.click();
  await list.waitFor();
  assert.equal(await requests(), 2, "Overlapping opens share the pending request");
  await configure({ pauseCheck: false });
  await page.evaluate(() => window.continueUpdateCheck());
  await list.getByRole("option", { name: "1.2.3", exact: true }).waitFor();
  assert.equal(await status.count(), 0, "An up-to-date installation has no status message");
  assert.ok(await section.getByRole("button", { name: "patch", exact: true }).isDisabled());
  await page.keyboard.press("Escape");
  assert.equal(await section.getByText("1.2.3", { exact: true }).count(), 1);
  assert.ok(await picker.getByText("1.2.3", { exact: true }).isVisible());

  await configure({ currentOnly: false });
  await toggle.click();
  await section.waitFor({ state: "hidden" });
  await toggle.click();
  const patch = section.getByRole("button", { name: "patch 1.2.4", exact: true });
  await patch.waitFor();
  assert.equal(await requests(), 3, "Reopening Settings fetches the new releases");
  assert.ok(await patch.isEnabled());
  await configure({ offline: true });
  await picker.click();
  await status.filter({ hasText: "Couldn’t check for updates" }).waitFor();
  assert.ok(await patch.isEnabled(), "A failed recheck preserves the previous choices");
  await page.keyboard.press("Escape");
  await configure({ offline: false });
  await picker.click();
  await status.waitFor({ state: "hidden" });
  await page.keyboard.press("Escape");
  await configure({ pinFails: true });
  await choose("1.2.4");
  await status.filter({ hasText: "Couldn’t select that version" }).waitFor();
  await configure({ pinFails: false });
  await picker.click();
  assert.ok(await front.getByRole("option", { name: /1\.4\.0.*Unavailable/ }).isDisabled());
  await front.getByRole("option", { name: "1.2.4", exact: true }).click();
  await picker.getByText("1.2.4", { exact: true }).waitFor();
  await patch.click();
  await section.getByRole("button", { name: "Retry patch 1.2.4", exact: true }).waitFor();
  await choose(/1\.3\.0.*Latest/);
  await choose("1.3.0");
  await picker.getByText("1.3.0", { exact: true }).waitFor();
  assert.equal(await section.getByText("1.2.3", { exact: true }).count(), 0);
  const centres = await section.locator("p, button").evaluateAll((items) =>
    items.map((item) => {
      const { top, height } = item.getBoundingClientRect();
      return top + height / 2;
    }),
  );
  assert.ok(
    Math.max(...centres) - Math.min(...centres) < 1,
    "The label, actions and picker share a row",
  );
  const minor = section.getByRole("button", { name: "minor 1.3.0", exact: true });
  assert.match(await minor.getAttribute("title"), /Running terminals will close/);
  await minor.click();
  const retry = section.getByRole("button", { name: "Retry minor 1.3.0", exact: true });
  await retry.waitFor();
  await configure({ applyFails: false });
  await retry.click();
  await section.getByRole("button", { name: "Restarting", exact: true }).waitFor();
  const operations = await page.evaluate(() =>
    window.pageCalls
      .filter(({ cmd }) => ["update_pick", "update_take", "update_restart"].includes(cmd))
      .map(({ cmd, args }) => [cmd, args.layer ?? null, args.version ?? null]),
  );
  assert.deepEqual(operations, [
    ["update_pick", null, "1.2.4"],
    ["update_pick", null, "1.2.4"],
    ["update_take", "ephemeral", "1.2.4"],
    ["update_pick", null, null],
    ["update_pick", null, "1.3.0"],
    ["update_take", "persistent", "1.3.0"],
    ["update_take", "persistent", "1.3.0"],
    ["update_restart", null, null],
  ]);
}
