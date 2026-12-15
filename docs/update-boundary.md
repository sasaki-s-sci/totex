# Update boundary

The installed shell owns the outer browser document, native window and CLI
service. The frontend runs in a same-origin child frame and owns React, hooks,
module stores, effects, rendering and styles. `index.html` is always served from
the installed bundle; `front.html` comes from the selected frontend release.
The shell is deliberately small and does not import React or application logic.

A signed schema-2 `ephemeral.json` declares two identities:

- `contract` identifies the shell and native implementation, native dependencies
  and configuration, shell source and installed Tauri API dependency. Changes to
  frontend logic or frontend dependencies do not change it.
- `viewsContract` identifies the stateful frontend and rendering bindings. JSX
  expression contents and CSS are excluded. Matching identities allow the
  existing rendering-slot update, preserving React and terminal DOM instances.

The native download path verifies the artifact signature and shell identity.
The version number says what a release costs the terminals. A minor release is
exactly a release that changes the line: the CLI service under
`src-tauri/persistent`, the shared host primitives compiled into it, and the dependencies
they lock. Taking one installs the bundle and restarts with the service it
carries, which closes every terminal. A patch release leaves the line alone and
never closes a terminal. It is one of two things, which `contract` says: pages
alone, applied live in the running shell, or a program change (`src-tauri/src`,
`src/shell`, the window configuration and the rest of what `contract` hashes),
which is installed and the window reopened over the service already running.
`scripts/release.py` derives the bump from its own line list and from
`scripts/shell-contract.json`, the same file list `shellContract()` in
`scripts/ephemeral-build.mjs` hashes, normalising release numbers the same way,
so a patch can never carry a line change. The first migration from the previous
schema-1 architecture also requires an installation.

## Keep the service boundary small

Choose ownership by whether the running service must execute the changed code,
not by whether the change is Rust, a new feature, or large. Window UI, filesystem
browsing and mutations, preferences and theme files belong to the patch side.
`src-tauri/src/fs_browse`, `src-tauri/src/app_settings` and
`src-tauri/src/themes` are compiled into the window only; the service cannot
import them. The host crate retains the home-directory helper and machine
primitives used for starting and maintaining local, WSL and SSH sessions.
Keep new window-only behavior out of that shared crate.

The persistent service owns PTYs, their retained output, and the wire protocol
used to connect a window. The window starts the update helper and controls
installation and relaunch. Only changes that replace the running terminal
service require a minor release. Do not exempt
individual shared files from the release check to force a patch classification.
A patch may replace the whole frontend or install/reopen the native window;
neither path may terminate the running terminals.

Moving browsing, preferences and themes out of the host crate is a one-time
service-source change and is conservatively classified as minor. Once that
boundary is installed, subsequent changes to those window modules are program
patches. Previously published minor releases are not renumbered by this change.

## Reopening the window

The window starts a detached helper and waits up to 15 seconds for it to read
the update plan and signal readiness. A failed handshake leaves the window
running. Once acknowledged, the helper waits for the window to close its pipe
before installation. The original window skips terminal shutdown during this
handoff. A patch reconnects to the running service. Only an installed release
on another line requests service replacement.

A failed installation clears the replacement request and tries to reopen the
previous app. If the OS refuses to launch the app, the helper retries five
times over 6.2 seconds. Failures are recorded in `keep/relaunch.log`.

## Full frontend replacement

1. Download and stage the signed frontend, preserving the committed selection.
2. Flush pending settings and capture explicit handoff state. Refuse a handoff
   if pending settings cannot be saved. Pause input in the old frame, keeping
   its pixels visible. Update-induced blur does not save file drafts.
3. Create a hidden, full-size candidate frame with its own JavaScript and CSS.
   Rehydrate state and reconnect terminal emulators to existing PTYs. Wait for
   rendering and tracked startup operations, with a 30-second startup timeout.
4. Verify the candidate's version and views identity, then confirm the native
   selection. Make the candidate visible and restore focus.
5. Unmount the old React tree, unregister its native listeners and callbacks,
   then remove its frame. Retirement cannot close shared workspace watchers or
   terminal processes.

If preparation or confirmation fails, dispose the candidate, roll back the
native selection and resume the old frame. Interrupted activation recovers the
previous committed selection at the next application launch. Hashed assets from
old fronts remain available during the run, and the installed shell's original
chunks remain available even when starting with a confirmed overlay.

`src/shell/state.ts` carries structured-cloneable state under explicit keys,
independent of hook order. Current coverage includes workspace roots and readings,
explorer panes, selected terminals, card rows and heights, file pages and unsaved
drafts. Drafts retain their original disk contents for conflict
checking. Focus/selection and terminal scroll/selection are restored where their
corresponding content remains available. Terminal replay is bounded by the
service's retained output; a new emulator is not the original emulator instance.

A program update or closing the window ends the process, so no frame is there
to take a snapshot. The main-window front keeps the workspace keys listed in
`src/shell/carried.ts` (workspace roots, explorer panes and folder-column visibility)
as the `totex.relaunch` document in the service's store as
they change, debounced, and once more right before `update_restart`. The store
is on disk, so the document outlives the window, a replaced service and an
ordinary close. The first main-window front of every launch takes them back
before rendering. Terminals are found running again on a patch and are gone on
a minor or after a close, and workspace readings are scanned again.

New features must explicitly register state they need to preserve. Changing a
value's representation requires a new key or migration. Transient dialogs,
arbitrary hook state and media playback are not automatically transferred.

The bridge uses the outer document's Tauri IPC implementation and metadata,
tracks subscriptions by frontend lifetime and forwards native drag regions.
Front frames are trusted signed application code, not an isolation boundary for
untrusted HTML. Embedded document previews keep their existing isolation.

## Checks

- `pnpm build` and `pnpm test`
- `python3 -m unittest discover -s tests -p 'test_*.py'`
- `cargo test --manifest-path src-tauri/Cargo.toml --workspace --lib`
- `cargo test --manifest-path src-tauri/Cargo.toml -p totex --lib a_press_downloads -- --ignored`
- Native asset tests verify that overlays cannot replace the outer shell and
  cannot hide its original chunks after relaunch. Native signed-download tests
  open three real PTYs and verify that each can still execute commands.
- Full frontend browser check: build the app, run
  `node tests/build-shell-fixture.mjs`, serve `dist` on port 18422 and
  `/tmp/totex-shell-next-dist` on port 18423, then call `verifyShell(page)` from
  `tests/shell.browser.mjs` with a fresh Playwright Page. This uses real
  production frontend builds, React and xterm with mocked native IPC. It checks
  new executable frontend code, draft and terminal handoff, confirmation failure,
  stable shell identity and native listener cleanup.
- Rendering-only browser check: build with
  `pnpm exec vite build --config tests/fixtures/ephemeral.config.mjs`, serve
  `/tmp/totex-ephemeral-browser` on port 18421, and call `verifyEphemeral(page)`
  from `tests/ephemeral.browser.mjs` with a fresh Playwright Page.

Browser checks do not replace native WebView tests on Windows, macOS and Linux.
Platform installers and native window integration need their respective runs.
