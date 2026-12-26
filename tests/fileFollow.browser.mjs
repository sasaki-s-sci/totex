import assert from "node:assert/strict";
import { installCanvasNative } from "./fixtures/canvas-native.mjs";

export async function verifyDraftSurvivesReplacement(page, base = "http://127.0.0.1:18422") {
  await installCanvasNative(page);
  await page.addInitScript(() => {
    if (window.top !== window) return;
    window.canvasStates["terminal-one"].panes = [
      { id: "note", kind: "file", path: "/tmp/note.txt" },
    ];
    const native = window.__TAURI_INTERNALS__;
    const invoke = native.invoke;
    native.invoke = async (cmd, args = {}) => {
      const result = await invoke(cmd, args);
      if (cmd === "read_file_head" && args.path === "/tmp/note.txt") {
        if (window.replacement === "binary") return { ...result, text: null };
        if (window.replacement === "large") return { ...result, text: "prefix", truncated: true };
      }
      return result;
    };
  });
  await page.goto(`${base}/tests/fixtures/pages.html?canvas&onlyterminals`);
  const note = page.getByRole("textbox", { name: "note.txt", exact: true });
  const status = page.locator(".file-standing");
  const attempts = () =>
    page.evaluate(() => window.pageCalls.filter(({ cmd }) => cmd === "write_file").length);
  for (const kind of ["binary", "large"]) {
    const original = await page.evaluate(() => window.pageFileText);
    await note.fill(`keep my ${kind} draft`);
    await page.evaluate((kind) => {
      window.replacement = kind;
      window.pageFileText = kind;
      window.pageEmit("fs:changed", ["/tmp"]);
    }, kind);
    await status.getByText("Conflict").waitFor();
    assert.equal(await note.innerText(), `keep my ${kind} draft`);
    assert.equal(await status.getByRole("button", { name: "Save over" }).count(), 0);
    const before = await attempts();
    await page.waitForTimeout(750);
    await note.press("Control+s");
    assert.equal(await attempts(), before, "Prevent even an already scheduled autosave");
    await page.locator('[data-canvas-pane="note"]').focus();
    await page.keyboard.press("Shift+F10");
    await page.getByRole("menuitem", { name: "Remove pane", exact: true }).click();
    await page.locator(".canvas-error").waitFor();
    assert.equal(await page.evaluate(() => window.pageFileText), kind);
    await page.evaluate((original) => {
      window.replacement = null;
      window.pageFileText = original;
      window.pageEmit("fs:changed", ["/tmp"]);
    }, original);
    await status.waitFor({ state: "detached" });
    await note.press("Control+s");
    await page.waitForFunction((kind) => window.pageFileText === `keep my ${kind} draft`, kind);
  }
}

export async function verifyLateFileDiff(page, base = "http://127.0.0.1:18422") {
  await installCanvasNative(page);
  await page.addInitScript(() => {
    if (window.top !== window) return;
    window.canvasStates["terminal-one"].panes = [
      { id: "note", kind: "file", path: "/tmp/note.txt" },
    ];
    const native = window.__TAURI_INTERNALS__;
    const invoke = native.invoke;
    native.invoke = async (cmd, args = {}) => {
      if (cmd === "directory_changes" && args.paths.includes("/tmp")) {
        const changed = window.clean ? {} : { "note.txt": "modified" };
        if (window.clean) window.cleanRead = true;
        return { "/tmp": { changed, ignored: [], allIgnored: false } };
      }
      if (cmd === "file_diff" && args.path === "/tmp/note.txt") {
        await new Promise((resolve) => {
          window.releaseDiff = resolve;
        });
        return {
          standing: "changed",
          patch: "+old",
          truncated: false,
          runs: [{ line: 1, lines: 1, mark: "added" }],
        };
      }
      return invoke(cmd, args);
    };
  });
  await page.goto(`${base}/tests/fixtures/pages.html?canvas&onlyterminals`);
  await page.waitForFunction(() => !!window.releaseDiff);
  await page.evaluate(() => {
    window.clean = true;
    window.dispatchEvent(new Event("focus"));
  });
  await page.waitForFunction(() => window.cleanRead);
  await page.evaluate(async () => {
    window.releaseDiff();
    await new Promise(requestAnimationFrame);
    await new Promise(requestAnimationFrame);
  });
  assert.equal(await page.locator(".file-preview__mark").count(), 0);
}

/** Following, a clash and a deletion on the real Window, against a file held in memory. */
export async function verifyFileFollow(page, base = "http://127.0.0.1:18422") {
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.addInitScript(() => {
    if (window.top !== window) return;
    localStorage.setItem("totex.language", "en");
    let serial = 0;
    const callbacks = new Map();
    const listeners = new Map();
    const canvases = {
      "terminal-one": { id: "terminal-one", revision: 0, panes: [] },
    };
    const file = { text: "alpha\nbeta\ngamma\n", exists: true, time: 1 };
    const modified = () => (location.search.includes("no-timestamp") ? null : file.time);
    window.file = file;
    window.calls = [];
    window.fileReads = 0;
    window.failReadOnce = false;
    window.firstStat = true;
    window.changeBeforeWrite = null;
    window.lastExpected = null;
    const told = () => {
      for (const [id, listener] of listeners)
        if (listener.event === "fs:changed")
          callbacks.get(listener.callback)?.({ event: listener.event, id, payload: ["/tmp"] });
    };
    window.changeFile = (text) => {
      if (text === null) file.exists = false;
      else Object.assign(file, { text, exists: true });
      file.time += 1;
      told();
    };
    window.__TAURI_INTERNALS__ = {
      metadata: { currentWindow: { label: "main" }, currentWebview: { label: "main" } },
      transformCallback(callback) {
        callbacks.set(++serial, callback);
        return serial;
      },
      unregisterCallback(id) {
        callbacks.delete(id);
      },
      async invoke(cmd, args) {
        window.calls.push(cmd);
        if (cmd === "canvas_read") return structuredClone(Object.values(canvases));
        if (cmd === "canvas_open")
          return structuredClone(canvases[args.id] ?? { id: args.id, revision: 0, panes: [] });
        if (cmd === "canvas_close") {
          delete canvases[args.id];
          return null;
        }
        if (cmd === "canvas_write") {
          const old = canvases[args.id] ?? { id: args.id, revision: 0, panes: [] };
          if (args.revision !== old.revision) throw new Error("The canvas changed");
          const next = {
            id: args.id,
            revision: old.revision + 1,
            panes: structuredClone(args.panes),
          };
          canvases[args.id] = next;
          return structuredClone(next);
        }
        if (cmd === "pty_attach") return { text: "Retained terminal\r\n", upto: 0 };
        if (cmd === "plugin:event|listen") {
          const id = ++serial;
          listeners.set(id, { event: args.event, callback: args.handler });
          return id;
        }
        if (cmd === "plugin:event|unlisten") return listeners.delete(args.eventId);
        if (
          [
            "pty_sessions",
            "list_roots",
            "describe_folders",
            "update_standing",
            "overseer_sessions",
            "overseer_statuses",
            "overseer_distros",
          ].includes(cmd)
        )
          return [];
        if (cmd === "app_settings_read")
          return {
            path: "/tmp/totex.json",
            text: JSON.stringify(args.initial),
            value: args.initial,
          };
        if (cmd === "stat_file") {
          if (window.unreachable) throw "no-such-file";
          if (args.path === "/tmp") throw "is-a-directory";
          if (args.path !== "/tmp/note.txt") return { size: 1, modifiedMs: 1 };
          if (window.firstStat && location.search.includes("changed-before-stat")) {
            file.text = "updated before watching\n";
            file.time++;
          }
          window.firstStat = false;
          if (!file.exists) throw "no-such-file";
          return { size: file.text.length, modifiedMs: modified() };
        }
        if (cmd === "read_file_head") {
          if (args.path !== "/tmp/note.txt")
            return { path: args.path, name: "x", text: "{}", size: 2, truncated: false };
          window.fileReads++;
          if (window.failReadOnce) {
            window.failReadOnce = false;
            throw "temporary-read-error";
          }
          if (!file.exists) throw "no-such-file";
          return {
            path: args.path,
            name: "note.txt",
            text: file.text,
            size: file.text.length,
            modifiedMs: args.withStamp ? modified() : null,
            truncated: false,
          };
        }
        if (cmd === "write_file") {
          if (args.path !== "/tmp/note.txt") return args.text.length;
          if (!file.exists) throw "no-such-file";
          if (window.changeBeforeWrite !== null) {
            file.text = window.changeBeforeWrite;
            // A copy preserving the timestamp can still change the bytes.
            window.changeBeforeWrite = null;
          }
          window.lastExpected = args.expected;
          if (args.expected !== file.text) throw "changed";
          file.text = args.text;
          file.time += 1;
          setTimeout(told, 30);
          return file.text.length;
        }
        if (cmd === "fs_create_entry") {
          if (file.exists) throw "already-exists";
          Object.assign(file, { exists: true, text: "", time: file.time + 1 });
          setTimeout(told, 30);
          return "/tmp/note.txt";
        }
        if (cmd === "file_diff")
          return { standing: "unknown", patch: "", truncated: false, runs: [] };
        return null;
      },
    };
    window.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener() {} };
  });
  await page.setViewportSize({ width: 1600, height: 1000 });
  await page.goto(`${base}/tests/fixtures/pages.html?canvas&grouped`);
  const notes = page.getByRole("textbox", { name: "note.txt", exact: true });
  const note = notes.first();
  const pane = page.locator('[data-session-canvas="terminal-one"] [data-canvas-pane="file-1"]');
  await note.waitFor();
  const text = () => note.evaluate((element) => element.textContent);
  await page.waitForFunction(() => window.calls.includes("stat_file"));
  assert.equal(await page.evaluate(() => window.fileReads), 1, "An unchanged file is read once");

  // 1. Followed: a change made elsewhere is taken up.
  await page.evaluate(() => window.changeFile("alpha\nbeta\ngamma\ndelta\n"));
  await page.waitForFunction(() =>
    document.querySelector('[role="textbox"][aria-label="note.txt"]').textContent.includes("delta"),
  );

  // 2. A clash: both change the last line before the page writes.
  await note.evaluate((element) => {
    element.focus();
    // Both writers append to "delta", immediately before the file's final newline.
    getSelection().collapse(element.firstChild, element.firstChild.textContent.lastIndexOf("\n"));
  });
  await page.keyboard.type("mine");
  await page.evaluate(() => window.changeFile("alpha\nbeta\ngamma\ndeltatheirs\n"));
  const standing = page.locator(".file-standing");
  await standing.getByText("Conflict").waitFor();
  await page.waitForTimeout(1200);
  assert.equal(await page.evaluate(() => window.file.text), "alpha\nbeta\ngamma\ndeltatheirs\n");
  assert.match(await text(), /deltamine\n$/);
  // Moving again leaves the page alone.
  await page.evaluate(() => window.changeFile("ALPHA\nbeta\ngamma\ndeltatheirs\n"));
  await page.waitForTimeout(400);
  assert.match(await text(), /^alpha[\s\S]*deltamine\n$/);
  // A blur does not write over the file either.
  await note.evaluate((element) => element.blur());
  await page.waitForTimeout(800);
  assert.equal(await page.evaluate(() => window.file.text), "ALPHA\nbeta\ngamma\ndeltatheirs\n");

  // Close must keep a conflicted draft, while switching terminals must retain the editor.
  await pane.focus();
  await page.keyboard.press("Shift+F10");
  await page.getByRole("menuitem", { name: "Remove pane", exact: true }).click();
  const held = await page.evaluate(async () => {
    await new Promise(requestAnimationFrame);
    return window.pageSnapshot();
  });
  assert.equal(
    held.values["canvas.terminals"]["terminal-one"].panes.some((pane) => pane.id === "file-1"),
    true,
  );
  assert.match(held.values["draft.1./tmp/note.txt"].text, /deltamine\n$/);
  await page.evaluate(() => {
    window.originalNote = document.querySelector('[role="textbox"][aria-label="note.txt"]');
  });
  await page.locator('[data-terminal-shown="true"] .xterm-helper-textarea').focus();
  await page.keyboard.press("Control+2");
  await page.locator('[data-session-canvas="terminal-two"]').waitFor({ state: "visible" });
  await note.waitFor({ state: "hidden" });
  await page.keyboard.press("Control+1");
  await note.waitFor({ state: "visible" });
  assert.equal(
    await page.evaluate(
      () =>
        window.originalNote === document.querySelector('[role="textbox"][aria-label="note.txt"]'),
    ),
    true,
  );
  assert.match(await text(), /deltamine\n$/);

  await standing.getByRole("button", { name: "Open beside" }).dispatchEvent("click");
  await page.waitForFunction(
    () => document.querySelectorAll('[role="textbox"][aria-label="note.txt"]').length === 2,
  );
  await page.waitForFunction(() =>
    [...document.querySelectorAll('[role="textbox"][aria-label="note.txt"]')].some((one) =>
      one.textContent.startsWith("ALPHA"),
    ),
  );

  await standing.getByRole("button", { name: "Save over" }).dispatchEvent("click");
  await standing.waitFor({ state: "detached" });
  assert.equal(await page.evaluate(() => window.file.text), "alpha\nbeta\ngamma\ndeltamine\n");
  // The page beside follows what was written.
  await page.waitForFunction(() =>
    document
      .querySelectorAll('[role="textbox"][aria-label="note.txt"]')[1]
      ?.textContent.endsWith("mine\n"),
  );

  const writes = () =>
    page.evaluate(
      () => window.calls.filter((cmd) => cmd === "write_file" || cmd === "fs_create_entry").length,
    );
  const shown = (count) =>
    page.waitForFunction(
      (count) =>
        document.querySelectorAll('[role="textbox"][aria-label="note.txt"]').length === count,
      count,
    );

  // 3. Replaced by a delete and a write, or on a host that stopped answering: both pages stay.
  await page.evaluate(() => {
    const { text } = window.file;
    window.changeFile(null);
    setTimeout(() => window.changeFile(text), 100);
  });
  await page.waitForTimeout(900);
  await shown(2);
  await page.evaluate(() => {
    window.unreachable = true;
    window.changeFile(window.file.text);
  });
  await page.waitForTimeout(900);
  await shown(2);
  assert.equal(await standing.count(), 0);
  await page.evaluate(() => {
    window.unreachable = false;
    window.changeFile(window.file.text);
  });

  // Deleted: the edited page stays and can be saved back, the one beside it closes.
  await note.press("Control+End");
  await page.keyboard.type("unsaved");
  await page.evaluate(() => window.changeFile(null));
  await standing.getByText("Deleted").waitFor();
  await shown(1);
  await standing.getByRole("button", { name: "Save" }).dispatchEvent("click");
  await page.waitForFunction(() => window.file.exists && window.file.text.includes("unsaved"));
  await standing.waitFor({ state: "detached" });

  // Deleted with nothing unsaved: closed on its own, without writing or an error.
  const before = await writes();
  await page.evaluate(() => window.changeFile(null));
  await shown(0);
  assert.equal(await standing.count(), 0);
  assert.equal(await page.locator(".canvas-error").count(), 0);
  assert.equal(await writes(), before);
  assert.equal(await page.evaluate(() => window.file.exists), false);

  // 4. A failed reread does not mark unseen bytes as read: returning focus retries it.
  await page.reload();
  await note.waitFor();
  await page.waitForFunction(() => window.calls.includes("stat_file"));
  const reads = await page.evaluate(() => window.fileReads);
  await page.evaluate(() => {
    window.failReadOnce = true;
    window.changeFile("CHANGED\nbeta\ngamma\n");
  });
  await page.waitForFunction((before) => window.fileReads > before, reads);
  assert.equal(await text(), "alpha\nbeta\ngamma\n");
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await page.waitForFunction(() =>
    document
      .querySelector('[role="textbox"][aria-label="note.txt"]')
      .textContent.startsWith("CHANGED"),
  );

  // 5. An external edit just before autosave must be checked by contents, even at the same size.
  await page.reload();
  await note.waitFor();
  await page.waitForFunction(() => window.calls.includes("stat_file"));
  await page.evaluate(() => {
    window.changeBeforeWrite = "OTHER\nbeta\ngamma\n";
  });
  await note.fill("LOCAL\nbeta\ngamma");
  await standing.getByText("Conflict").waitFor();
  assert.equal(await page.evaluate(() => window.lastExpected), "alpha\nbeta\ngamma\n");
  assert.equal(await page.evaluate(() => window.file.text), "OTHER\nbeta\ngamma\n");
  assert.equal(await note.innerText(), "LOCAL\nbeta\ngamma");
  await standing.getByRole("button", { name: "Save over" }).dispatchEvent("click");
  await standing.waitFor({ state: "detached" });
  assert.equal(await page.evaluate(() => window.lastExpected), "OTHER\nbeta\ngamma\n");
  assert.equal(await page.evaluate(() => window.file.text), "LOCAL\nbeta\ngamma");
  await pane.focus();
  await page.keyboard.press("Shift+F10");
  await page.getByRole("menuitem", { name: "Remove pane", exact: true }).click();
  await note.waitFor({ state: "detached" });

  // A conflict can also be discarded explicitly without overwriting the external edit.
  await page.reload();
  await note.waitFor();
  await page.waitForFunction(() => window.calls.includes("stat_file"));
  await note.fill("LOCAL\nbeta\ngamma");
  await page.evaluate(() => window.changeFile("OTHER\nbeta\ngamma\n"));
  await standing.getByText("Conflict").waitFor();
  await standing
    .getByRole("button", { name: "Discard edits and close", exact: true })
    .dispatchEvent("click");
  await note.waitFor({ state: "detached" });
  assert.equal(await page.evaluate(() => window.file.text), "OTHER\nbeta\ngamma\n");
  assert.equal(await page.evaluate(() => window.calls.includes("write_file")), false);

  // A change between the opening read and watcher startup must not become its baseline.
  await page.goto(`${base}/tests/fixtures/pages.html?canvas&grouped&changed-before-stat`);
  await page.waitForFunction(
    () =>
      document.querySelector('[role="textbox"][aria-label="note.txt"]')?.textContent ===
      "updated before watching\n",
  );

  // A restored backup can reuse the deleted file's size and timestamp.
  await page.reload();
  await note.waitFor();
  await page.waitForFunction(() => !window.firstStat);
  await page.waitForFunction(
    () =>
      document.querySelector('[role="textbox"][aria-label="note.txt"]')?.textContent ===
      "updated before watching\n",
  );
  const stamp = await page.evaluate(() => window.file.time);
  await page.evaluate(() => window.changeFile(null));
  await page.waitForTimeout(100);
  await page.evaluate((time) => {
    window.file.time = time - 1;
    window.changeFile("RESTORE before watching\n");
  }, stamp);
  await page.waitForFunction(
    () =>
      document.querySelector('[role="textbox"][aria-label="note.txt"]')?.textContent ===
      "RESTORE before watching\n",
  );
  // Without a timestamp the second same-size edit must still be read.
  await page.goto(`${base}/tests/fixtures/pages.html?canvas&grouped&no-timestamp`);
  await note.waitFor();
  await page.waitForFunction(() => window.fileReads >= 2);
  for (const word of ["OTHER", "AGAIN"]) {
    await page.evaluate((word) => window.changeFile(`${word}\nbeta\ngamma\n`), word);
    await page.waitForFunction(
      (word) =>
        document
          .querySelector('[role="textbox"][aria-label="note.txt"]')
          ?.textContent.startsWith(word),
      word,
    );
  }
  assert.deepEqual(errors, []);
}
