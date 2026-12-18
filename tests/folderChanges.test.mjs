import assert from "node:assert/strict";
import { after, afterEach, test } from "node:test";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { createServer } from "vite";

const server = await createServer({ configFile: false, server: { watch: null, ws: false } });
const { watchChanges, refreshChanges, changesIn } =
  await server.ssrLoadModule("/src/folder/changes.ts");
after(() => server.close());
afterEach(() => clearMocks());
globalThis.window = new EventTarget();
globalThis.document = { visibilityState: "visible", hidden: false, hasFocus: () => true };
const settled = () => new Promise(setImmediate);

test("a burst refreshes only the affected folders before the next full poll", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval"] });
  const calls = [];
  mockIPC((_, { paths }) => {
    calls.push(paths);
    return {};
  });
  t.after(watchChanges("/a", () => {}));
  t.after(watchChanges("/b", () => {}));
  const close = watchChanges("/c", () => {});
  t.mock.timers.tick(200);
  await settled();
  assert.deepEqual(calls, [["/a", "/b", "/c"]]);

  refreshChanges("/a");
  refreshChanges("/c");
  refreshChanges("/a");
  close();
  t.mock.timers.tick(200);
  await settled();
  assert.deepEqual(calls[1], ["/a"]);

  t.mock.timers.tick(5600);
  await settled();
  assert.deepEqual(calls[2], ["/a", "/b"], "Unwatched descendants still get checked");
  refreshChanges("/b");
  window.dispatchEvent(new Event("focus"));
  t.mock.timers.tick(200);
  await settled();
  assert.deepEqual(calls[3].sort(), ["/a", "/b"]);
  assert.equal(calls.length, 4, "Focus absorbs a pending partial refresh");
});

test("a hidden window catches up on focus without polling on writes", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval"] });
  const calls = [];
  mockIPC((_, { paths }) => {
    calls.push(paths);
    return {};
  });
  t.after(watchChanges("/repo", () => {}));
  t.mock.timers.tick(200);
  await settled();
  try {
    document.hidden = true;
    document.visibilityState = "hidden";
    refreshChanges("/repo");
    t.mock.timers.tick(12000);
    await settled();
    assert.equal(calls.length, 1);
  } finally {
    document.hidden = false;
    document.visibilityState = "visible";
  }
  window.dispatchEvent(new Event("focus"));
  await settled();
  assert.equal(calls.length, 2);
});

test("changes and newly opened folders during a read get another reading", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval"] });
  const first = Promise.withResolvers();
  const calls = [];
  const clean = { changed: {}, ignored: [], allIgnored: false };
  const ignored = { ...clean, ignored: ["run.log"] };
  mockIPC((command, { paths }) => {
    assert.equal(command, "directory_changes");
    calls.push(paths);
    return calls.length === 1 ? first.promise : { "/repo": clean, "/repo/logs": ignored };
  });
  t.after(watchChanges("/repo", () => {}));
  t.mock.timers.tick(200);
  await settled();
  assert.equal(calls.length, 1);

  refreshChanges();
  t.after(watchChanges("/repo/logs", () => {}));
  t.mock.timers.tick(200);
  await settled();
  assert.equal(calls.length, 1, "Reads must not overlap");

  first.resolve({ "/repo": { ...clean, changed: { logs: "added" } } });
  await settled();
  assert.equal(calls.length, 2, "Refresh must not wait for the six-second polling interval");
  assert.deepEqual(calls[1], ["/repo", "/repo/logs"]);
  assert.deepEqual(changesIn("/repo"), clean);
  assert.deepEqual(changesIn("/repo/logs"), ignored);
});
