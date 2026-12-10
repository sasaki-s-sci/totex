import assert from "node:assert/strict";
import { after, afterEach, test } from "node:test";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { createServer } from "vite";

// Exercise the update command with a shell that can refuse activation before loading a frame.
const dependencies = {
  "../../ephemeral/runtime":
    "export const ephemeralIdentity = () => ({ version: '' }); export const swapEphemeral = () => {};",
  "../../shell/bridge":
    "export const connection = { activate: (...args) => globalThis.activateUpdate(...args) };",
};
const server = await createServer({
  configFile: false,
  server: { watch: null },
  plugins: [
    {
      name: "update-shell-fixture",
      enforce: "pre",
      resolveId(source, importer) {
        if (importer?.endsWith("/src/lib/update/take.ts") && source in dependencies)
          return `\0${source}`;
      },
      load(id) {
        return dependencies[id.slice(1)];
      },
    },
  ],
});
globalThis.window ??= {};
window.parent = window;
window.crypto ??= globalThis.crypto;
const { take } = await server.ssrLoadModule("/src/lib/update/take.ts");
const store = await server.ssrLoadModule("/src/lib/update/store.ts");
const { keepFrontValue } = await server.ssrLoadModule("/src/shell/state.ts");
after(() => server.close());
afterEach(() => {
  clearMocks();
  delete globalThis.activateUpdate;
});

test("a late startup response cannot replace standing refreshed after activation", async () => {
  for (const fails of [false, true]) {
    const pending = [];
    mockIPC((command) => {
      assert.equal(command, "update_standing");
      return new Promise((resolve, reject) => pending.push({ resolve, reject }));
    });
    const startup = store.askStanding(true);
    const refreshed = store.askStanding(true);
    const current = [{ layer: "ephemeral", at: "1.2.4" }];
    pending[1].resolve(current);
    await refreshed;
    if (fails) pending[0].reject(new Error("Startup request failed"));
    else pending[0].resolve([{ layer: "ephemeral", at: "1.2.3" }]);
    await startup;
    assert.deepEqual(store.state.rungs, current);
    assert.deepEqual(await store.askStanding(), current);
  }
});

test("a failed capabilities check can be retried without losing the running version", async () => {
  const rungs = ["persistent", "ephemeral"].map((layer) => ({ layer, at: "1.2.3", can: true }));
  let available = true;
  mockIPC((command) => {
    if (!available) throw new Error("Native updater unavailable");
    if (command === "update_standing") return rungs;
    if (command === "update_choices") return [];
    assert.fail(command);
  });
  await store.askStanding(true);
  available = false;
  await store.askStanding(true);
  await store.askChoices();
  assert.equal(store.state.check, "failed");
  assert.deepEqual(store.state.rungs, rungs);
  available = true;
  await store.askChoices();
  assert.equal(store.state.check, "done");
  assert.deepEqual(store.state.choices, []);
});

test("a shell refusing activation rolls back the staged patch so it can be retried", async () => {
  const calls = [];
  let pending = false;
  mockIPC((command) => {
    calls.push(command);
    if (command === "update_take") {
      if (pending) throw new Error("an ephemeral update is waiting for activation");
      pending = true;
      return "taken";
    }
    if (command === "rollback_front") pending = false;
    if (command === "update_standing") return [];
  });
  globalThis.activateUpdate = async () => {
    throw new Error("Frontend is not active");
  };
  assert.equal(await take("ephemeral", "1.2.4"), "failed");
  assert.equal(pending, false);
  assert.deepEqual(calls, ["update_take", "rollback_front", "update_standing"]);

  calls.length = 0;
  globalThis.activateUpdate = async (version) => {
    assert.equal(version, "1.2.4");
    pending = false;
  };
  assert.equal(await take("ephemeral", "1.2.4"), "swapped");
  assert.deepEqual(calls, ["update_take", "update_standing"]);
});

test("a failed workspace save prevents restart and can be retried", async () => {
  const roots = [{ kind: "folder", root: "/project" }];
  keepFrontValue("window.roots", roots);
  const calls = [];
  let fails = true;
  mockIPC((command, args) => {
    calls.push(command);
    if (command === "update_take") return "taken";
    if (command === "persistent_put") {
      assert.equal(args.name, "totex.relaunch");
      assert.deepEqual(args.value.values["window.roots"], roots);
      if (fails) throw new Error("Disk full");
    }
    if (command === "update_standing") return [];
  });
  assert.equal(await take("persistent", "1.3.0"), "failed");
  assert.deepEqual(calls, ["update_take", "persistent_put", "update_standing"]);

  calls.length = 0;
  fails = false;
  assert.equal(await take("persistent", "1.3.0"), "ready");
  assert.deepEqual(calls, ["update_take", "persistent_put", "update_restart", "update_standing"]);
});
