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

test("OpenCode TUI binds its visible session family and reconnects after the relay exits", async (t) => {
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
    writeFileSync(new URL("./binder-pid", import.meta.url), String(process.pid));
    for await (const line of lines) record(JSON.parse(line));
    record("closed");`,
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
  let route = { type: "session", sessionID: "root" };
  const select = (sessionID) => {
    route = sessionID ? { type: "session", sessionID } : { type: "home" };
    change();
  };
  const stop = plugin.setup({
    location: { directory: dir },
    ui: { router: { current: () => route } },
    data: {
      session: {
        get: (id) => ({ id, location: { directory: dir } }),
        root: (id) => (id === "child" ? "root" : id),
        family: (root) => (root === "root" ? ["root", "child"] : [root]),
      },
    },
  });
  t.after(stop);
  await until((rows) => rows.length === 1);
  process.kill(Number(await readFile(join(dir, "binder-pid"), "utf8")));
  await until((rows) => rows.length === 2);
  select("child");
  select("other");
  select(null);
  stop();
  const rows = await until((records) => records.at(-1)?.[2] === "closed");
  assert.ok(rows.every(([mode, agent]) => mode === "bind" && agent === "opencode"));
  assert.deepEqual(
    rows.map((row) => row[2]),
    [
      { sessionID: "root", sessionIDs: ["child", "root"] },
      { sessionID: "root", sessionIDs: ["child", "root"] },
      { sessionID: "other", sessionIDs: ["other"] },
      { sessionID: null },
      "closed",
    ],
  );
});
