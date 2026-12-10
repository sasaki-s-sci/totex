import assert from "node:assert/strict";
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { setTimeout as wait } from "node:timers/promises";
import { fileURLToPath, pathToFileURL } from "node:url";

const pkg = new URL("../plugins/totex/", import.meta.url);
const manifest = JSON.parse(await readFile(new URL("package.json", pkg), "utf8"));

test("OpenCode 2 configures the shared MCP without capturing terminal credentials", async () => {
  const { default: plugin } = await import(new URL(manifest.exports["."], pkg));
  assert.equal(await plugin.setup({ location: { workspaceID: "remote" } }), undefined);
  const name = "totex";
  let disposed = false;
  const finish = await plugin.setup({
    location: { directory: "/same" },
    mcp: {
      transform: (edit) => {
        for (const disabled of [true, false]) {
          edit({
            get: () => ({ type: "local", command: ["custom"], disabled }),
            set: () => assert.fail("Replaced a configured MCP"),
          });
        }
        let server;
        edit({
          get: () => undefined,
          set: (id, value) => {
            assert.equal(id, name);
            server = value;
          },
        });
        assert.deepEqual(server, {
          type: "local",
          command: ["node", fileURLToPath(new URL("bridge.mjs", pkg)), "mcp", "opencode"],
          environment: { TOTEX_MCP_URL: "", TOTEX_MCP_TOKEN: "" },
        });
        return {
          dispose() {
            disposed = true;
          },
        };
      },
    },
  });
  await finish();
  assert.ok(disposed);
});

test("OpenCode TUI route changes bind its visible family and report only the current root after acknowledgement", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "totex-open code-"));
  const address = process.env.TOTEX_MCP_URL;
  t.after(async () => {
    if (address === undefined) delete process.env.TOTEX_MCP_URL;
    else process.env.TOTEX_MCP_URL = address;
    await rm(dir, { recursive: true, force: true });
  });
  const entry = join(dir, manifest.exports["./tui"]);
  await copyFile(new URL(manifest.exports["./tui"], pkg), entry);
  const solid = join(dir, "node_modules", "solid-js");
  await mkdir(solid, { recursive: true });
  await writeFile(
    join(solid, "package.json"),
    JSON.stringify({ name: "solid-js", type: "module", exports: "./index.js" }),
  );
  await writeFile(
    join(solid, "index.js"),
    `let refresh; export function createEffect(effect) { refresh = effect; effect(); } export function createRoot(setup) { return setup(() => { refresh = undefined; }); } export function change() { refresh?.(); }`,
  );
  const { change } = await import(pathToFileURL(join(solid, "index.js")).href);
  await writeFile(
    join(dir, "bridge.mjs"),
    `
    import { appendFileSync, writeFileSync } from "node:fs";
    import { createInterface } from "node:readline";
    const [mode,agent] = process.argv.slice(2);
    const record = (data) => appendFileSync(new URL("./reports", import.meta.url), JSON.stringify([mode,agent,data])+"\\n");
    const lines = createInterface({ input: process.stdin });
    if (mode === "bind") {
      writeFileSync(new URL("./binder-pid", import.meta.url), String(process.pid));
      for await (const line of lines) {
        record(JSON.parse(line));
        process.stdout.write('{"ok":true}\\n');
      }
      record("closed");
    } else {
      let text="";
      for await (const line of lines) text += line;
      record(JSON.parse(text));
    }`,
  );
  const { default: plugin } = await import(pathToFileURL(entry).href);
  const reports = async () =>
    (await readFile(join(dir, "reports"), "utf8").catch(() => ""))
      .trim()
      .split("\n")
      .filter(Boolean)
      .map((line) => JSON.parse(line));
  const until = async (predicate) => {
    for (let attempt = 0; attempt < 150; attempt++) {
      const result = await reports();
      if (predicate(result)) return result;
      await wait(20);
    }
    assert.fail("Missing OpenCode bridge event");
  };
  delete process.env.TOTEX_MCP_URL;
  assert.equal(plugin.setup({}), undefined);
  process.env.TOTEX_MCP_URL = "http://127.0.0.1:1/s/aa";
  assert.equal(plugin.setup({ location: { workspaceID: "remote" } }), undefined);
  const listeners = new Map();
  let pending = [];
  let route = { type: "session", sessionID: "root" };
  const select = (sessionID) => {
    route = sessionID ? { type: "session", sessionID } : { type: "home" };
    change();
  };
  const event = (type, data) => listeners.get(type)({ type, data });
  const stop = plugin.setup({
    location: { directory: dir },
    ui: { router: { current: () => route } },
    data: {
      session: {
        get: (id) => ({ id, location: { directory: dir } }),
        root: (id) => (id === "child" ? "root" : id),
        family: (root) => (root === "root" ? ["root", "child"] : [root]),
        form: { sync: async () => {}, list: () => pending },
        permission: { sync: async () => {}, list: () => [] },
        status: () => "idle",
      },
      on(type, cb) {
        listeners.set(type, cb);
        return () => listeners.delete(type);
      },
    },
  });
  t.after(stop);
  event("session.execution.started", { sessionID: "root" });
  event("session.step.started", { sessionID: "root" });
  event("session.execution.started", { sessionID: "child" });
  event("session.retry.scheduled", { sessionID: "root", error: { message: "private" } });
  event("session.step.started", { sessionID: "root" });
  event("permission.asked", { sessionID: "root", id: "permission", resources: ["private"] });
  event("form.created", { form: { sessionID: "root", id: "form", fields: ["private"] } });
  event("permission.replied", { sessionID: "root", requestID: "permission", reply: "once" });
  event("form.replied", { sessionID: "root", id: "form", answer: { text: "private" } });
  event("form.cancelled", { sessionID: "root", id: "cancelled" });
  event("session.execution.succeeded", { sessionID: "root" });
  await until((rows) => rows.at(-1)?.[2]?.type === "session.idle");
  // A closed native connection must rebind the current route and restore already-open requests.
  pending = [{ id: "restored" }];
  process.kill(Number(await readFile(join(dir, "binder-pid"), "utf8")));
  await until((rows) => rows.at(-1)?.[2]?.properties?.id === "restored");
  pending = [];
  select("child");
  select("other");
  event("session.execution.failed", { sessionID: "root", error: { message: "private" } });
  event("session.execution.interrupted", { sessionID: "other", reason: "private" });
  event("session.execution.failed", { sessionID: "other", error: { message: "private" } });
  await until((rows) => rows.filter((r) => r[2]?.type === "session.error").length === 2);
  select(null);
  event("session.execution.started", { sessionID: "other" });
  stop();
  const rows = await until((records) => records.at(-1)?.[2] === "closed");
  assert.ok(!JSON.stringify(rows).includes("private"));
  assert.ok(rows.every(([, agent]) => agent === "opencode"));
  assert.deepEqual(
    rows.filter(([mode]) => mode === "bind").map((row) => row[2]),
    [
      { sessionID: "root", sessionIDs: ["child", "root"] },
      { sessionID: "root", sessionIDs: ["child", "root"] },
      { sessionID: "other", sessionIDs: ["other"] },
      { sessionID: null },
      "closed",
    ],
  );
  assert.deepEqual(
    rows
      .filter(([mode]) => mode === "hook")
      .map(([, , { type, properties }]) => [type, properties]),
    [
      ["session.status", { sessionID: "root", status: { type: "busy" } }],
      ["session.status", { sessionID: "root", status: { type: "retry" } }],
      ["session.status", { sessionID: "root", status: { type: "busy" } }],
      ["permission.asked", { sessionID: "root", id: "permission" }],
      ["question.asked", { sessionID: "root", id: "form" }],
      ["permission.replied", { sessionID: "root", requestID: "permission" }],
      ["question.replied", { sessionID: "root", requestID: "form" }],
      ["question.rejected", { sessionID: "root", requestID: "cancelled" }],
      ["session.idle", { sessionID: "root" }],
      ["question.asked", { sessionID: "root", id: "restored" }],
      ["session.error", { sessionID: "other", error: { name: "MessageAbortedError" } }],
      ["session.error", { sessionID: "other" }],
    ],
  );
  assert.equal(listeners.size, 0);
});
