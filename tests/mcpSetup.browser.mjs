import assert from "node:assert/strict";

async function installSetupNative(page) {
  await page.addInitScript(() => {
    if (window.top !== window) return;
    let serial = 0;
    let settings;
    const callbacks = new Map();
    const local = "/projects/local";
    const wsl = "\\\\wsl.localhost\\Ubuntu\\home\\a\\project";
    const plugins = {
      codex: "codex plugin marketplace add sasaki-s-sci/totex && codex plugin add totex@totex",
      claude: "claude plugin install totex --marketplace sasaki-s-sci/totex",
      opencode: 'opencode plugin add "github:sasaki-s-sci/totex#main::path:plugins/totex"',
    };
    const pluginUrl = "https://github.com/sasaki-s-sci/totex/tree/main/plugins/totex";
    const replies = {
      [local]: {
        commands: { ...plugins, opencodeV1: "'/opt/totex' --register-agent-status opencode" },
        pluginUrl,
        environment: "Linux",
      },
      [wsl]: {
        commands: {
          ...plugins,
          opencodeV1:
            "'/mnt/c/Program Files/totex/totex.exe' --register-agent-status opencode --wsl Ubuntu --home /home/dev/.config/opencode",
        },
        pluginUrl,
        environment: "WSL · Ubuntu",
      },
    };
    const document = () => ({
      path: "/tmp/mcp-setup-settings.json",
      text: JSON.stringify(settings),
      value: structuredClone(settings),
    });
    window.mcpSetupFixture = {
      local,
      wsl,
      replies,
      modes: { [local]: "pending", [wsl]: "ready" },
      port: null,
      calls: [],
      pending: [],
      copied: [],
      refuseCopy: false,
      saved: null,
    };
    const fixture = window.mcpSetupFixture;
    window.__TAURI_INTERNALS__ = {
      metadata: { currentWindow: { label: "main" }, currentWebview: { label: "main" } },
      transformCallback(callback) {
        callbacks.set(++serial, callback);
        return serial;
      },
      unregisterCallback(id) {
        callbacks.delete(id);
      },
      async invoke(cmd, args = {}) {
        fixture.calls.push({ cmd, args });
        if (cmd === "plugin:event|listen") return ++serial;
        if (cmd === "app_settings_read") {
          settings = {
            ...args.initial,
            language: "en",
            mcpServing: localStorage.getItem("mcp.fixture.enabled") === "true",
          };
          fixture.saved = structuredClone(settings);
          return document();
        }
        if (cmd === "app_settings_patch") {
          settings = { ...settings, ...args.patch };
          fixture.saved = structuredClone(settings);
          localStorage.setItem("mcp.fixture.enabled", String(settings.mcpServing));
          return document();
        }
        if (cmd === "mcp_serving") return fixture.port;
        if (cmd === "mcp_serve") {
          fixture.port = 26374;
          return fixture.port;
        }
        if (cmd === "mcp_stop") {
          fixture.port = null;
          return null;
        }
        if (cmd === "mcp_setup") {
          const mode = fixture.modes[args.cwd];
          if (mode === "error") {
            fixture.port = null;
            throw new Error(
              "Could not start totex MCP at http://127.0.0.1:26374/mcp: address already in use",
            );
          }
          if (mode === "pending")
            return new Promise((resolve) => fixture.pending.push({ cwd: args.cwd, resolve }));
          if (!replies[args.cwd]) throw new Error("Unexpected terminal folder");
          fixture.port = 26374;
          return structuredClone(replies[args.cwd]);
        }
        if (cmd.startsWith("mcp_"))
          throw new Error("Unexpected MCP credential or registration request");
        if (cmd === "plugin:clipboard-manager|write_text") {
          if (fixture.refuseCopy) throw new Error("Clipboard unavailable");
          fixture.copied.push(args.text);
          return null;
        }
        if (cmd === "pty_sessions")
          return [
            { id: "mcp-local", cwd: local, rows: 24, cols: 80, meta: '{"branch":"local"}' },
            { id: "mcp-wsl", cwd: wsl, rows: 24, cols: 80, meta: '{"branch":"wsl"}' },
          ];
        if (cmd === "pty_attach") return { text: "Retained terminal\r\n", upto: 0 };
        if (cmd === "canvas_open") return { id: args.id, revision: 0, panes: [] };
        if (cmd === "workspace_statuses") return {};
        if (
          [
            "canvas_read",
            "pty_doing",
            "pty_standing",
            "list_roots",
            "describe_folders",
            "git_readings",
            "status_worktrees",
            "update_standing",
          ].includes(cmd)
        )
          return [];
        return null;
      },
    };
    window.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener() {} };
  });
}

const enabledCheckbox = (page) =>
  page.getByRole("checkbox", { name: "Enable MCP for all folders", exact: true });
const commandBox = (page) => page.getByLabel("Codex MCP registration command", { exact: true });

async function savedEnabled(page, enabled) {
  await page.waitForFunction(
    (enabled) =>
      window.mcpSetupFixture.saved?.mcpServing === enabled &&
      localStorage.getItem("mcp.fixture.enabled") === String(enabled),
    enabled,
  );
}

async function switchTerminal(page, number, id) {
  await page
    .getByRole("complementary", { name: "Settings" })
    .getByRole("button", { name: "Close", exact: true })
    .focus();
  await page.keyboard.press(`Control+${number}`);
  await page.waitForFunction(
    async (id) => (await window.mcpSetupSnapshot()).values["sessions.active"] === id,
    id,
  );
}

async function openAgent(page, name) {
  const disclosure = page.getByRole("group", { name, exact: true });
  const toggle = disclosure.getByRole("button", { name, exact: true });
  await toggle.waitFor();
  if ((await toggle.getAttribute("aria-expanded")) !== "true") await toggle.click();
  return disclosure;
}

async function assertCommand(page, command) {
  await openAgent(page, "Codex");
  await page.waitForFunction(
    (command) =>
      document.querySelector('[aria-label="Codex MCP registration command"]')?.textContent ===
      command,
    command,
  );
  assert.equal(await commandBox(page).textContent(), command);
  assert.equal(await commandBox(page).evaluate((element) => element.isContentEditable), false);
  assert.equal(
    await commandBox(page).evaluate((element) => getComputedStyle(element).whiteSpace),
    "pre",
  );
}

async function verifyCommandRow(panel, name) {
  const row = panel.getByRole("group", { name, exact: true });
  const pre = row.getByLabel(`${name} MCP registration command`);
  const copy = row.getByRole("button", { name: `Copy ${name} command`, exact: true });
  const before = await copy.boundingBox();
  const bounds = await row.boundingBox();
  assert.ok(Math.abs(before.x + before.width - bounds.x - bounds.width) < 1);
  assert.equal(
    await pre.evaluate((el) => {
      const range = el.ownerDocument.createRange();
      range.selectNodeContents(el.firstElementChild);
      return range.getClientRects().length;
    }),
    1,
    "The entire command occupies one visual line",
  );
  const distance = await pre.evaluate((el) => {
    el.scrollLeft = el.scrollWidth;
    return el.scrollLeft;
  });
  assert.ok(distance > 0, "Only the command scrolls horizontally");
  assert.deepEqual(await copy.boundingBox(), before);
  const fields = await row.locator("button, a, pre").evaluateAll((els) =>
    els.map((el) => {
      const r = el.getBoundingClientRect();
      return [r.top, r.bottom];
    }),
  );
  assert.ok(
    Math.max(...fields.map((f) => f[0])) < Math.min(...fields.map((f) => f[1])),
    "All controls share the row",
  );
}

/** Real Settings, PageWorkspace and xterm; native preparation never writes Codex configuration. */
export async function verifyMcpSetup(page, base = "http://127.0.0.1:18422") {
  const errors = [];
  const collect = (error) => errors.push(error.message);
  page.on("pageerror", collect);
  try {
    await installSetupNative(page);
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.goto(`${base}/tests/fixtures/mcp-setup.html`);
    await enabledCheckbox(page).waitFor();
    const panel = page.getByRole("complementary", { name: "Settings", exact: true });
    assert.equal(await panel.getByText("Resume", { exact: true }).count(), 0);
    assert.equal(await enabledCheckbox(page).isChecked(), false);
    assert.equal(await commandBox(page).count(), 0);
    assert.equal(
      await page.evaluate(() =>
        window.mcpSetupFixture.calls.some(({ cmd }) => cmd === "mcp_setup"),
      ),
      false,
    );

    await enabledCheckbox(page).check();
    await savedEnabled(page, true);
    await page.getByText("Preparing command…", { exact: true }).waitFor();
    assert.equal(await commandBox(page).count(), 0);
    await page.waitForFunction(() => window.mcpSetupFixture.pending.length > 0);
    const replies = await page.evaluate(() => {
      const fixture = window.mcpSetupFixture;
      fixture.modes[fixture.local] = "ready";
      for (const request of fixture.pending.splice(0))
        request.resolve(structuredClone(fixture.replies[request.cwd]));
      return { local: fixture.replies[fixture.local], wsl: fixture.replies[fixture.wsl] };
    });
    await panel.getByRole("group", { name: "Codex", exact: true }).waitFor();
    assert.equal(await panel.getByText("Agent plugins", { exact: true }).count(), 0);
    assert.equal(await panel.getByText("Installation guide", { exact: true }).count(), 0);
    assert.equal(await commandBox(page).isVisible(), false);
    const expanded = panel.getByRole("button", {
      name: /^(Codex|Claude Code|OpenCode)$/,
      expanded: true,
    });
    assert.equal(await expanded.count(), 0);
    assert.equal(await panel.getByText("Environment", { exact: true }).count(), 0);
    assert.equal(await panel.getByText(replies.local.environment, { exact: true }).count(), 0);
    await assertCommand(page, replies.local.commands.codex);
    assert.equal(await expanded.count(), 1);
    for (const [name, slug] of [
      ["Codex", "codex"],
      ["Claude Code", "claude-code"],
      ["OpenCode", "opencode"],
    ]) {
      const section = await openAgent(page, name);
      const link = section.getByRole("link", {
        name: `Open the ${name} plugin repository`,
        exact: true,
      });
      const url = `${replies.local.pluginUrl}#${slug}`;
      assert.equal(await link.getAttribute("href"), url);
      await link.click();
      assert.ok(
        await page.evaluate(
          (url) =>
            window.mcpSetupFixture.calls.some(
              (call) => call.cmd === "plugin:opener|open_url" && call.args.url === url,
            ),
          url,
        ),
      );
    }
    const claudeSummary = panel.getByRole("button", { name: "Claude Code", exact: true });
    await claudeSummary.press("Space");
    assert.equal(await expanded.count(), 2);
    assert.ok(await commandBox(page).isVisible());
    await claudeSummary.press("Enter");
    assert.equal(await expanded.count(), 3);
    assert.equal(
      await page.getByText("Launch totex and run this command", { exact: false }).count(),
      0,
    );
    for (const [agent, name] of [
      ["claude", "Claude Code"],
      ["opencode", "OpenCode"],
    ]) {
      const section = page.getByRole("group", { name, exact: true });
      assert.equal(
        await section.getByLabel(`${name} MCP registration command`).textContent(),
        replies.local.commands[agent],
      );
      const copy = section.getByRole("button", { name: `Copy ${name} command`, exact: true });
      assert.equal(await copy.textContent(), "", "The copy action contains only an icon");
      assert.equal(await copy.locator("svg").count(), 1);
      await copy.focus();
      await page.keyboard.press("Enter");
      await section.getByTitle("Copied", { exact: true }).waitFor();
      assert.equal(await section.getByRole("status").textContent(), "Copied");
      assert.equal(
        await page.evaluate(() => window.mcpSetupFixture.copied.at(-1)),
        replies.local.commands[agent],
      );
    }
    await page.evaluate(() => {
      window.mcpSetupFixture.copied.length = 0;
    });
    assert.equal(await page.evaluate(() => window.mcpSetupFixture.port), 26374);
    assert.equal(await panel.getByText(/These commands also register status hooks/).count(), 0);
    await page.setViewportSize({ width: 720, height: 1000 });
    for (const agent of ["Codex", "Claude Code", "OpenCode"]) await verifyCommandRow(panel, agent);
    const copyCodex = panel.getByRole("button", { name: "Copy Codex command", exact: true });
    await copyCodex.click();
    await panel.getByRole("group", { name: "Codex", exact: true }).getByTitle("Copied").waitFor();
    assert.deepEqual(await page.evaluate(() => window.mcpSetupFixture.copied), [
      replies.local.commands.codex,
    ]);
    await page.setViewportSize({ width: 1440, height: 1000 });

    await enabledCheckbox(page).uncheck();
    await savedEnabled(page, false);
    await commandBox(page).waitFor({ state: "detached" });
    await page.reload();
    await enabledCheckbox(page).waitFor();
    assert.equal(await enabledCheckbox(page).isChecked(), false, "OFF survives a settings reload");
    assert.equal(
      await page.evaluate(() =>
        window.mcpSetupFixture.calls.some(({ cmd }) => cmd === "mcp_setup"),
      ),
      false,
    );
    await page.evaluate(() => {
      const fixture = window.mcpSetupFixture;
      fixture.modes[fixture.local] = "error";
    });
    await enabledCheckbox(page).check();
    await savedEnabled(page, true);
    await page.getByText("Could not prepare the command.", { exact: false }).waitFor();
    await page
      .getByText("http://127.0.0.1:26374/mcp: address already in use", { exact: false })
      .waitFor();
    assert.equal(await commandBox(page).count(), 0);
    await page.evaluate(() => {
      const fixture = window.mcpSetupFixture;
      fixture.modes[fixture.local] = "ready";
    });
    await page.getByRole("button", { name: "Retry", exact: true }).click();
    await assertCommand(page, replies.local.commands.codex);
    assert.equal(await page.evaluate(() => window.mcpSetupFixture.port), 26374);

    await page.evaluate(() => {
      window.mcpSetupFixture.refuseCopy = true;
    });
    await copyCodex.click();
    await page.getByText("Could not copy. Select and copy the command.", { exact: true }).waitFor();
    assert.equal(await commandBox(page).textContent(), replies.local.commands.codex);
    await page.evaluate(() => {
      window.mcpSetupFixture.refuseCopy = false;
    });
    await copyCodex.click();
    await copyCodex.and(page.getByTitle("Copied", { exact: true })).waitFor();

    await switchTerminal(page, 2, "mcp-wsl");
    await assertCommand(page, replies.wsl.commands.codex);
    assert.equal(await panel.getByText(replies.wsl.environment, { exact: true }).count(), 0);
    const openCode = await openAgent(page, "OpenCode");
    await openCode.getByRole("combobox", { name: "OpenCode version" }).click();
    await page.getByRole("option", { name: "1.x", exact: true }).click();
    assert.equal(
      await openCode.getByLabel("OpenCode MCP registration command").textContent(),
      replies.wsl.commands.opencodeV1,
    );
    await openCode.getByRole("button", { name: "Copy OpenCode command" }).click();
    assert.equal(
      await page.evaluate(() => window.mcpSetupFixture.copied.at(-1)),
      replies.wsl.commands.opencodeV1,
    );
    await openCode.getByRole("combobox", { name: "OpenCode version" }).click();
    await page.getByRole("option", { name: "2.x", exact: true }).click();
    assert.equal(await enabledCheckbox(page).isChecked(), true, "ON applies to another folder");
    await page.setViewportSize({ width: 720, height: 1000 });
    await verifyCommandRow(panel, "Codex");
    assert.equal(await panel.getByTitle("Copied", { exact: true }).count(), 0);
    await copyCodex.click();
    assert.equal(
      await page.evaluate(() => window.mcpSetupFixture.copied.at(-1)),
      replies.wsl.commands.codex,
    );
    await page.setViewportSize({ width: 1440, height: 1000 });

    await page.evaluate(() => {
      const fixture = window.mcpSetupFixture;
      fixture.modes[fixture.local] = "pending";
    });
    await switchTerminal(page, 1, "mcp-local");
    await page.getByText("Preparing command…", { exact: true }).waitFor();
    await page.waitForFunction(() => window.mcpSetupFixture.pending.length > 0);
    await switchTerminal(page, 2, "mcp-wsl");
    await assertCommand(page, replies.wsl.commands.codex);
    await page.evaluate(() => {
      const fixture = window.mcpSetupFixture;
      for (const request of fixture.pending.splice(0))
        request.resolve({ command: "stale preparation must never be shown", environment: "Old" });
    });
    await page.evaluate(() => new Promise(requestAnimationFrame));
    await assertCommand(page, replies.wsl.commands.codex);
    assert.equal(
      await page.getByText("stale preparation must never be shown", { exact: true }).count(),
      0,
    );

    await enabledCheckbox(page).uncheck();
    await savedEnabled(page, false);
    await page.waitForFunction(() => window.mcpSetupFixture.port === null);
    await switchTerminal(page, 1, "mcp-local");
    assert.equal(await enabledCheckbox(page).isChecked(), false, "OFF applies to every folder");
    assert.equal(await commandBox(page).count(), 0);
    const oldSteps = [
      "'/opt/totex  preview/totex' --register-agent-status claude",
      "claude mcp remove --scope user totex",
    ];
    await page.evaluate((steps) => {
      const fixture = window.mcpSetupFixture;
      fixture.modes[fixture.local] = "ready";
      delete fixture.replies[fixture.local].pluginUrl;
      fixture.replies[fixture.local].commands.claude = steps.join("\r\n");
    }, oldSteps);
    await enabledCheckbox(page).check();
    await savedEnabled(page, true);
    await assertCommand(page, replies.local.commands.codex);
    const oldClaude = await openAgent(page, "Claude Code");
    assert.equal(await oldClaude.locator("pre").innerText(), oldSteps.join("; "));
    await oldClaude.getByRole("button", { name: "Copy Claude Code command" }).click();
    assert.equal(
      await page.evaluate(() => window.mcpSetupFixture.copied.at(-1)),
      oldSteps.join("; "),
    );

    const state = await page.evaluate(async () => {
      const fixture = window.mcpSetupFixture;
      return {
        calls: fixture.calls,
        saved: fixture.saved,
        stored: JSON.stringify({
          local: { ...localStorage },
          session: { ...sessionStorage },
          snapshot: await window.mcpSetupSnapshot(),
        }),
      };
    });
    for (const { args } of state.calls.filter(({ cmd }) => cmd === "mcp_setup"))
      assert.deepEqual(Object.keys(args), ["cwd"], "Preparation passes only the current folder");
    for (const { args } of state.calls.filter(({ cmd }) => cmd === "app_settings_patch"))
      assert.deepEqual(Object.keys(args.patch), ["mcpServing"]);
    assert.equal(state.saved.mcpServing, true);
    assert.equal(
      state.stored.includes("codex plugin marketplace"),
      false,
      "Commands are not stored with UI settings",
    );
    assert.equal(JSON.stringify(state.saved).includes("codex plugin marketplace"), false);
    assert.equal(
      state.calls.some(({ cmd }) => cmd === "pty_write"),
      false,
      "Preparing and copying never executes the registration command",
    );
    assert.ok(
      state.calls
        .filter(({ cmd }) => cmd.startsWith("mcp_"))
        .every(({ cmd }) => ["mcp_setup", "mcp_serving", "mcp_serve", "mcp_stop"].includes(cmd)),
      "Setup never reads credentials or asks the backend to register Codex",
    );
    await page.reload();
    await enabledCheckbox(page).waitFor();
    assert.equal(await enabledCheckbox(page).isChecked(), true, "ON survives a settings reload");
    await page.getByText("Preparing command…", { exact: true }).waitFor();
    const theme = panel.getByRole("combobox", { name: "Theme", exact: true });
    await theme.click();
    const choices = page.getByRole("listbox", { name: "Theme", exact: true });
    await choices.getByRole("option", { selected: true }).waitFor();
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("Escape");
    await choices.waitFor({ state: "hidden" });
    assert.equal(await theme.evaluate((field) => field === document.activeElement), true);
    await theme.press("ArrowDown");
    await choices.waitFor();
    await page.getByRole("button", { name: "Terminal 2", exact: true }).click();
    await choices.waitFor({ state: "hidden" });
    await page.waitForFunction(
      async () => (await window.mcpSetupSnapshot()).values["sessions.active"] === "mcp-wsl",
    );
    assert.equal(await panel.isVisible(), true);
    const terminal = page.locator('#cli-sidebar [data-terminal-shown="true"]');
    await terminal.locator(".xterm-screen").click();
    await page.keyboard.type("pwd");
    await page.waitForFunction(() =>
      window.mcpSetupFixture.calls
        .filter(({ cmd }) => cmd === "pty_write")
        .map(({ args }) => args.data)
        .join("")
        .includes("pwd"),
    );
    await page.keyboard.press("Escape");
    assert.equal(await panel.isVisible(), true);
    await panel.getByRole("button", { name: "Close", exact: true }).press("Escape");
    await panel.waitFor({ state: "hidden" });
    const toggle = page.getByRole("button", { name: "Settings", exact: true });
    await toggle.click();
    await panel.waitFor();
    await toggle.click();
    await panel.waitFor({ state: "hidden" });
    assert.deepEqual(errors, []);
    return "MCP toggle persistence, fixed-port startup retry, exact clipboard, selected-terminal context and stale completion";
  } finally {
    await page.keyboard.up("Control");
    page.off("pageerror", collect);
  }
}
