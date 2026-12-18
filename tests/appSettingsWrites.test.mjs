import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { DEFAULT_SETTINGS } from "../src/lib/appSettingsModel.ts";

globalThis.window ??= {};
afterEach(() => clearMocks());
let serial = 0;
const document = (value) => ({ path: "/settings.json", text: JSON.stringify(value), value });
const fresh = () => import(`../src/lib/appSettings.ts?write-test=${++serial}`);

test("focus reloads preserve unchanged snapshots and still surface edits and recovery", async () => {
  let current = document(DEFAULT_SETTINGS);
  mockIPC(() => {
    if (!current) throw new Error("unavailable");
    return structuredClone(current);
  });
  const settings = await fresh();
  await settings.loadSettings();
  const first = settings.settingsNow();
  const original = settings.settingsDocument();
  let notifications = 0;
  settings.subscribeSettings(() => notifications++);
  await settings.refreshSettings();
  assert.equal(notifications, 0);
  assert.equal(settings.settingsNow(), first);
  assert.equal(settings.settingsDocument(), original);
  current.text += "\n";
  await settings.refreshSettings();
  assert.equal(settings.settingsDocument().text, current.text);
  assert.equal(settings.settingsNow(), first);
  current = null;
  await settings.refreshSettings();
  assert.match(settings.settingsError(), /unavailable/);
  current = settings.settingsDocument();
  await settings.refreshSettings();
  assert.equal(settings.settingsError(), null);
  current = document({ ...DEFAULT_SETTINGS, terminalText: 135 });
  await settings.refreshSettings();
  assert.equal(settings.settingsNow().terminalText, 135);
  assert.equal(notifications, 4);
});

test("batched edits preserve the appearance layers and terminal settings", async () => {
  const patches = [];
  const saved = structuredClone(DEFAULT_SETTINGS);
  saved.appearance.colors = "custom";
  saved.appearance.effects = "glow";
  saved.terminalText = 125;
  mockIPC((command, args) => {
    if (command === "app_settings_read") return document(DEFAULT_SETTINGS);
    assert.equal(command, "app_settings_patch");
    patches.push(args.patch);
    return document(saved);
  });
  const settings = await fresh();
  await settings.loadSettings();
  settings.updateSettings({ appearance: { colors: "custom" } });
  settings.updateSettings({ terminalText: 125 });
  settings.updateSettings({ appearance: { effects: "glow" } });
  await settings.flushSettings();
  assert.deepEqual(patches, [
    { appearance: { colors: "custom", effects: "glow" }, terminalText: 125 },
  ]);
  assert.deepEqual(settings.settingsNow(), saved);
});

test("failed writes retain nested edits and newer choices win when retried", async () => {
  const entered = Promise.withResolvers();
  const writing = Promise.withResolvers();
  const patches = [];
  const saved = structuredClone(DEFAULT_SETTINGS);
  saved.appearance = { colors: "custom", style: "second", effects: "glow" };
  mockIPC(async (command, args) => {
    if (command === "app_settings_read") return document(DEFAULT_SETTINGS);
    assert.equal(command, "app_settings_patch");
    patches.push(args.patch);
    if (patches.length === 1) {
      entered.resolve();
      await writing.promise;
    }
    return document(saved);
  });
  const settings = await fresh();
  await settings.loadSettings();
  settings.updateSettings({ appearance: { colors: "custom", style: "first" } });
  const first = settings.flushSettings();
  await entered.promise;
  settings.updateSettings({ appearance: { style: "second", effects: "glow" } });
  writing.reject(new Error("disk full"));
  await first;
  assert.match(settings.settingsError(), /disk full/);
  await settings.flushSettingsForHandoff();
  assert.deepEqual(patches[1], {
    appearance: { colors: "custom", style: "second", effects: "glow" },
  });
  assert.deepEqual(settings.settingsNow(), saved);
  assert.equal(settings.settingsError(), null);
});

test("a completed write preserves pending appearance choices while the next save waits", async () => {
  const entered = Promise.withResolvers();
  const writing = Promise.withResolvers();
  const saved = structuredClone(DEFAULT_SETTINGS);
  saved.appearance.colors = "custom";
  let count = 0;
  mockIPC(async (command, args) => {
    if (command === "app_settings_read") return document(saved);
    assert.equal(command, "app_settings_patch");
    if (++count === 1) {
      entered.resolve();
      await writing.promise;
    }
    saved.appearance = { ...saved.appearance, ...args.patch.appearance };
    return document(structuredClone(saved));
  });
  const settings = await fresh();
  await settings.loadSettings();
  settings.updateSettings({ appearance: { style: "first" } });
  const first = settings.flushSettings();
  await entered.promise;
  settings.updateSettings({ appearance: { style: "second" } });
  writing.resolve();
  await first;
  assert.equal(settings.settingsNow().appearance.style, "second");
  assert.equal(settings.settingsNow().appearance.colors, "custom");
  await settings.flushSettings();
  assert.equal(saved.appearance.style, "second");
});
