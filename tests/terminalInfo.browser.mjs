import assert from "node:assert/strict";
import { installCanvasNative } from "./fixtures/canvas-native.mjs";

export async function verifyTerminalInfo(page, baseURL) {
  await installCanvasNative(page);
  await page.addInitScript(() => {
    if (window.top !== window) return;
    window.pageReports = [
      {
        id: "terminal-one",
        report: {
          title: "Remove summary fields from sidebar",
          status: "running",
          cli: { agent: "codex", sessionId: "codex-one", status: "loading" },
          name: "Old name",
          doing: "Old summary",
          updatedAt: 1795910400000,
        },
      },
      {
        id: "terminal-two",
        report: {
          title: "Verify removal of sidebar summary fields",
          status: "success",
          cli: { agent: "claude", sessionId: "claude-two", status: "idle" },
        },
      },
    ];
    window.pageStanding = ["terminal-one", "terminal-two"].map((id) => ({
      id,
      doing: "agent",
      asking: false,
      running: "codex",
      said: "work",
      tail: "prompt",
    }));
    const native = window.__TAURI_INTERNALS__.invoke;
    window.__TAURI_INTERNALS__.invoke = async (cmd, args) => {
      if (cmd === "pty_standing" && window.standingFailed)
        throw new Error("Temporarily unavailable");
      if (cmd === "mcp_reports" && window.reportsFailed) throw new Error("Temporarily unavailable");
      const value = await native(cmd, args);
      if (cmd === "app_settings_read") {
        value.value.monitor.enabled = false;
        value.value.cardText = 120;
        value.text = JSON.stringify(value.value);
      }
      return value;
    };
  });
  await page.goto(`${baseURL}/tests/fixtures/pages.html?canvas&grouped&onlyterminals`);
  const heading = page.locator("#cli-sidebar .terminal-heading");
  const title = heading.locator(".terminal-heading__title");
  const state = heading.locator(".terminal-heading__status");
  const waitStatus = async (status, label) => {
    await heading.locator(`[data-status="${status}"]`).waitFor();
    assert.equal(await state.getAttribute("aria-label"), label);
    assert.equal(await state.innerText(), "", "Status is an icon without visible text");
    assert.equal(await state.locator("svg").count(), 1);
  };
  await title.getByText("Remove summary fields from sidebar", { exact: true }).waitFor();
  await waitStatus("loading", "Loading");
  assert.deepEqual(await heading.locator(":scope > *").allTextContents(), [
    "tmp",
    "1",
    "",
    "Remove summary fields from sidebar",
  ]);
  const fonts = await heading
    .locator(":scope > *")
    .evaluateAll((elements) => elements.map((element) => getComputedStyle(element).fontSize));
  assert.equal(new Set(fonts).size, 1);
  assert.equal(fonts[0], "13.2px", "Every header field follows the text-size setting");
  assert.equal(
    await page.locator("#cli-sidebar .terminal-report, #cli-sidebar dl, #cli-sidebar time").count(),
    0,
  );
  assert.equal(await page.getByText(/Old name|Old summary/).count(), 0);
  assert.equal(await page.locator("main .terminal-heading").count(), 0);
  assert.equal(
    await state
      .locator(".monitor-spin")
      .evaluate((element) => getComputedStyle(element).animationName),
    "monitor-spin",
  );
  await page.emulateMedia({ reducedMotion: "reduce" });
  assert.equal(
    await state.locator("svg").evaluate((element) => getComputedStyle(element).animationName),
    "none",
  );
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.evaluate(() => {
    window.originalTerminal = document.querySelector('[data-terminal="terminal-one"] .xterm');
    window.originalAttaches = window.pageCalls.filter((call) => call.cmd === "pty_attach").length;
    window.pageReports[0].report.title = 'Remove <img src="bad" onerror="alert(1)"> from header';
    window.pageReports[0].report.cli.status = "idle";
    window.pageStanding = [
      {
        id: "terminal-one",
        doing: "agent",
        asking: false,
        running: "codex",
        said: "work",
        tail: "prompt",
      },
    ];
  });
  await waitStatus("idle", "Idle");
  await title
    .getByText('Remove <img src="bad" onerror="alert(1)"> from header', { exact: true })
    .waitFor();
  assert.equal(await heading.locator("img").count(), 0);
  assert.equal(await state.getAttribute("title"), "Idle · Coding agent lifecycle API");
  for (const [status, label] of [
    ["running", "Running"],
    ["permission", "Asking"],
    ["failure", "Failed"],
    ["idle", "Idle"],
  ]) {
    await page.evaluate((status) => {
      window.pageReports[0].report.cli.status = status;
    }, status);
    await waitStatus(status, label);
  }
  await page.evaluate(() => {
    window.reportsFailed = true;
  });
  await waitStatus("unknown", "Unknown");
  await page.evaluate(() => {
    window.reportsFailed = false;
    window.standingFailed = true;
    window.pageReports[0].report.status = "success";
  });
  await state.waitFor({ state: "detached" });
  await page.evaluate(() => {
    window.standingFailed = false;
    window.pageReports[0].report.cli = null;
  });
  await waitStatus("unknown", "Unknown");
  assert.equal(await state.locator(".monitor-spin").count(), 0);
  for (const running of ["pnpm test", null]) {
    await page.evaluate((running) => {
      Object.assign(window.pageStanding[0], { doing: "idle", running });
    }, running);
    await state.waitFor({ state: "detached" });
  }
  await page.keyboard.press("Control+2");
  await title.getByText("Verify removal of sidebar summary fields", { exact: true }).waitFor();
  await page.evaluate(() => {
    window.pageReports[0].report.title = "Remove the old login option from settings";
  });
  await page.waitForTimeout(1200);
  assert.equal(await title.innerText(), "Verify removal of sidebar summary fields");
  await page.keyboard.press("Control+1");
  await title.getByText("Remove the old login option from settings", { exact: true }).waitFor();
  assert.ok(
    await page.evaluate(
      () =>
        window.originalTerminal === document.querySelector('[data-terminal="terminal-one"] .xterm'),
    ),
  );
  assert.equal(
    await page.evaluate(() => window.pageCalls.filter((call) => call.cmd === "pty_attach").length),
    await page.evaluate(() => window.originalAttaches),
  );
  assert.ok(
    await page
      .locator('[data-terminal="terminal-one"] .xterm-helper-textarea')
      .evaluate((element) => element === document.activeElement),
  );
  assert.equal(
    await page.evaluate(
      () => window.pageCalls.filter((call) => call.cmd === "monitor_configure").length,
    ),
    0,
  );
  await page.getByRole("button", { name: "Hide page sidebar", exact: true }).click();
  await heading.waitFor({ state: "hidden" });
  await page.waitForTimeout(150);
  const reads = await page.evaluate(
    () => window.pageCalls.filter((call) => call.cmd === "mcp_reports").length,
  );
  await page.evaluate(() => {
    window.pageReports[0].report.title = "Verify removal of the old login option";
  });
  await page.waitForTimeout(1200);
  assert.equal(
    await page.evaluate(() => window.pageCalls.filter((call) => call.cmd === "mcp_reports").length),
    reads,
  );
  await page.getByRole("button", { name: "Show page sidebar", exact: true }).click();
  await title.getByText("Verify removal of the old login option", { exact: true }).waitFor();
  await page.evaluate(() => {
    window.reportsFailed = true;
  });
  await page.waitForTimeout(1200);
  assert.equal(await title.innerText(), "Verify removal of the old login option");
  await page.evaluate(() => {
    window.reportsFailed = false;
    window.standingFailed = false;
    window.pageStanding = [];
    window.pageReports = [];
  });
  await page.waitForFunction(
    () => document.querySelector(".terminal-heading__title")?.textContent === "",
  );
  await state.waitFor({ state: "detached" });
  assert.equal(await heading.locator(".terminal-heading__folder").innerText(), "tmp");
  return {
    contextualTitle: true,
    animatedStatus: true,
    reducedMotion: true,
    noExtraFields: true,
    isolation: true,
    terminalRetained: true,
  };
}
