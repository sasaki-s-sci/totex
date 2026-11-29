# Terminal canvases

Each canvas tab belongs to a folder and can contain several terminals that share
its panes. The center displays the selected canvas, filling the available area
with panes separated by straight lines. The header shows canvas names and terminal
numbers; the right sidebar displays the selected terminal's output and chat input.
The same folder can have several independent canvases.

Hold Ctrl+Shift to offer folders for a new canvas. Up/Down choose a folder;
Ctrl+Shift+A or Enter creates the canvas. Left/Right dismiss the folder offer and
select an existing canvas; Ctrl+Shift+X closes that canvas and all its terminals.
Releasing either modifier or pressing Escape cancels the folder offer.
Ctrl+X closes just the current terminal and leaves its canvas available.
Terminal numbers run consecutively across canvas tabs from left to right.
Ctrl+A inserts beside the current terminal in its canvas, or starts the first
terminal in an empty canvas, and shifts later numbers.
Each sidebar can be closed completely; a small arrow near the top reopens it,
including over an expanded resource, without discarding its contents.
Explorer entries use ordinary folder/file icons. The placement control is an
outline circle before placement and a filled circle after it. Ignored entries dim
both text and icons unless a Git change needs to be highlighted.

Switching terminals changes the canvas and terminal together. Each terminal has
one xterm instance and keeps its DOM renderer; returning to it redraws the current
buffer without changing the PTY size or asking the application to redraw. Inactive
canvases remain mounted, so an iframe's DOM, JavaScript state and scroll position
survive a terminal switch. A full page reload or replacing the iframe URL can
reload that application.

Drag a boundary between canvas panes to change their relative widths or heights.
The proportions are retained per terminal. Focus a boundary and use arrow keys
for keyboard resizing; Escape cancels a drag.

Right-click a sidebar layout preview, or focus it and press Shift+F10, to see its
path or URL with a copy icon at the right edge, followed by open, remove and hide.
Open sends URLs to the browser and selects files in the left folder sidebar,
scrolling to the file even when it is beyond the first batch of rows. Selection
highlights leave the layout unchanged. Hiding keeps the editor draft
or live page mounted while the other panes fill the available space. A permanent
strip below the layout spans the full folder-column width, separate from the preview
frame. It holds hidden resources in the order they were hidden,
using a small format or web icon and a three-character label. Hover for the full
name, click to restore, or right-click for open, show, remove and copy actions. Hidden
choices belong to each canvas and survive restarting the app. Removing a hidden
resource still saves edited files first and never deletes the source file.
Drag a layout preview into the strip to hide it, or drag a hidden item back into
the layout to show it. Dropping at an edge previews and applies that split. An
empty layout also accepts hidden items; Escape cancels either drag.
Hidden items also drag directly to the sidebar's trash icon, without showing
them first. Removal saves edited files first and leaves the source file intact.

Removing a pane preserves the current splits and resized divider proportions.
Its sibling pane or sibling group fills the removed branch; other branches stay
in place. The canvas and miniature animate the expansion for 300ms, or apply it
immediately when reduced motion is enabled. Live content remains mounted.

Cards inserted by the selected terminal have blue edges in the canvas, layout
map and hidden strip. Collected URL cards use their emitting terminal. Switching
terminals changes only the color, retaining layout and live content. The service
assigns each new pane's `terminalId` from the authenticated writing terminal and
keeps it through later edits and rearrangements. Supplied attribution cannot
replace the stored owner. Old cards with no recorded owner remain neutral.
This requires updating the terminal service as well as the frontend.

In the native window, URL-card clicks, terminal links and URL input check the
page's response headers before inserting a pane. A blocked frame policy or
cross-origin redirect opens the external browser and leaves the canvas unchanged.
The check sends no browser cookies or credentials and does not read the body.
CSP ancestor policies take precedence over X-Frame-Options, following the
[frame-ancestors rules](https://www.w3.org/TR/CSP3/#directive-frame-ancestors).
Authentication-dependent or script-driven restrictions may not be detectable by
this header check. An unavailable diagnostic keeps the existing embedded-page
behavior; local development servers retain their startup retry and error view.

## Keyboard and files

| Action | Keys |
| --- | --- |
| Select a terminal and its canvas | Ctrl+number |
| Move between terminals across canvases | Ctrl+Up/Down |
| Move between canvas tabs | Ctrl+Left/Right or Ctrl+Shift+Left/Right |
| Start a terminal in the current canvas | Ctrl+A |
| Close the current terminal | Ctrl+X from the terminal |
| Choose a folder for a new canvas | Hold Ctrl+Shift and use Up/Down |
| Create a new canvas and terminal | Ctrl+Shift+A (or Enter while a folder is offered) |
| Close the current canvas and all its terminals | Ctrl+Shift+X |
| Select a canvas pane | Hold Ctrl+Space and use the arrows |
| Add an empty pane | Ctrl+A while holding Ctrl+Space |
| Remove the selected pane | Ctrl+X while holding Ctrl+Space |
| Open the selected pane's menu | Shift+F10 or the Context Menu key |
| Resume typing in the terminal | Release Space or Ctrl |
| Toggle a focused text file's raw/preview view | Ctrl+Shift+V |

Canvas control is active only while Ctrl+Space is held. Releasing it returns
focus to the current terminal. Removing a pane removes its display, not its
source file. An edited file must save successfully before its pane or terminal
can be closed. Right-click a pane to see its file name and path (or served URL),
**Expand**, **Add pane** and **Remove pane**. **Open URL** supplies a borderless
address field; clicking a terminal URL opens it in that terminal's canvas.
Empty canvases and panes collect URLs emitted by known shell commands, grouped
by the terminal numbers in the header. Clicking a URL card opens it in the canvas;
right-click or Shift+F10 offers the same canvas, browser and copy actions as a
terminal URL. Terminal file paths also retain their Open and Copy actions.

**Expand** opens the existing file or preview in an overlay. Its editor, iframe
and media player remain mounted in place, retaining drafts, application state and
playback position. Close the overlay to return to the grid; switching terminals
also closes it. Expansion does not change the canvas layout stored through MCP.
Escape closes it when focus is in the canvas document; inside an embedded
application, use the overlay's **Close** button.

HTML previews and served applications forward right-clicks to the same canvas
menu through the native window's frame bridge. Left clicks, scrolling, selection
and application input keep their normal behavior. From the terminal, Ctrl+Space
and Shift+F10 also open the selected pane's menu. A menu opened during held
selection remains usable after releasing the chord.

Double-click an explorer file to open it in the current terminal's canvas. Drag
a file onto an empty pane to fill it, or onto a pane's edge to add a pane beside
it. A drop in the middle of a running web application belongs to its upload
handler. The native window forwards dropped file bytes to the application when
the WebView owns the OS drop; absolute filesystem paths are not exposed.
Applications that require trusted OS drag events can reject that forwarding.
Agents supply URLs and paths through MCP; there is no canvas path
input. Editor shortcuts keep their normal text-editing behavior.
The center's top strip moves the native window when dragged. It has no permanent
line and becomes visible only on hover; file dropping remains available below it.

Text view selection is available through MCP or Ctrl+Shift+V on the focused
file, with no on-canvas chooser. Text files wrap by default and have no line-number
gutter; edit markers remain in the text's left margin. Raw data is the existing editor. Preview renders Markdown, HTML, SVG, CSV
and TSV; other text remains a literal, read-only reading. Switching saves the
draft first and stays in the editor if saving fails. Local HTML previews are
scriptless; use a localhost iframe for a running application.

MCP explicitly chooses the renderer, including for URLs without an extension.

## Canvas in an external browser

Choose **Open canvas in browser** from the canvas menu to open that canvas in a
regular browser tab. It stays pinned to its terminal when the native window
switches terminals. Both views use the same revisioned panes and file saves;
MCP canvas changes reach both. Embedded applications have their own browser
instance, which survives subsequent terminal switches.

Browser automation MCP can click, type, inspect and operate the tab's contents,
including its embedded applications. The existing totex `canvas` tool continues
to read and update the panes. No browser-tab management commands are added.

The window serves the tab on an authenticated loopback URL. That URL grants
access to one canvas and its files, so treat it as private. Browser code cannot
call general native commands or read arbitrary paths; add new local files through
the native canvas or its MCP tool. Closing the terminal or the native window
ends access. This feature requires a native window update, with no change to the
running terminal service.

## Agent-driven evidence

Starting totex starts its MCP listener at the fixed loopback address
`127.0.0.1:26374`. The shared endpoint exposes `canvas` and `terminal`; each call is routed to
the terminal running that Codex thread. MCP is enabled by default for new
settings. The Canvas section in Settings has one app-wide enable switch:
turning it on enables MCP for every folder, and turning it off stops access for
all folders. An explicit `"mcpServing": false` remains disabled. A port conflict
is reported as an error instead of silently choosing another port. The explorer
has no MCP button.

Settings → Canvas groups MCP setup by environment and then by agent, with separate
command and copy controls for Codex, Claude Code and OpenCode. Copying never
executes a command. The Codex command invokes the totex executable with
`--register-codex-mcp`; start Codex normally afterwards. Shared Codex daemons are
supported, and terminal shells need no connection variables or reopening.
Codex's `/mcp` shows the connection.

The settings command and registration check the running server's MCP handshake
and `canvas` tool first. If an older terminal service is still running, registration
reports the incompatibility and leaves Codex's settings unchanged. Updating the
window alone does not replace that service; it must be updated or restarted once
its running terminals can be closed safely.

Registration writes a stable credential-bearing loopback URL into Codex's MCP
configuration and puts `thread-id` first in `tui.terminal_title`, preserving the
other title items. Totex associates Codex's terminal title with its thread
metadata on MCP calls. Switching the visible terminal or running two Codex
threads in the same folder does not redirect their canvases.
Codex canvas reads and writes require this metadata, including calls through a
legacy per-terminal URL or bearer token. The resolved terminal must also match
that credential's owner. Do not use an inherited `TOTEX_MCP_URL` as a fallback:
a shared agent process can retain another terminal's environment. Missing or
mismatched identities return a tool error without reading or changing a canvas.
Keep the `thread-id` title item enabled. If the same conversation is opened in
two terminals, canvas calls report the ambiguity instead of choosing a terminal.
The private credential is retained in `~/.totex/mcp-token` across app restarts.

Claude Code and OpenCode register the totex executable as a local stdio server,
using their own `mcp add` commands. The relay reads `TOTEX_MCP_URL` at agent
startup, validates the loopback terminal address, and forwards JSON-RPC to the
explicit `/s/<token>/terminal` endpoint. Each terminal token is scoped to its
live terminal; it cannot select another canvas. Existing Codex endpoints retain
metadata checks, and Codex identities sent to the terminal endpoint must still
match its owner. New terminals opened with MCP enabled receive the address.
Use a separate Claude Code or OpenCode CLI process in each terminal; attaching
multiple terminals to one shared agent server is not supported by this transport.
In WSL the registered shell command passes the current terminal address to the
Windows executable at runtime, so it reaches Windows loopback under NAT too.
No current terminal credential is written into the registration command.
Claude registration replaces only its user-scoped `totex` entry. OpenCode's CLI
manages its own config format and scope (global in v1, project in v2); run the
shown command in the project where it is needed.

Registration syntax follows the [Claude Code MCP documentation](https://code.claude.com/docs/en/mcp),
[OpenCode MCP documentation](https://opencode.ai/docs/mcp-servers/) and its
[v1.18.18 CLI implementation](https://github.com/anomalyco/opencode/blob/v1.18.18/packages/opencode/src/cli/cmd/mcp.ts).

For WSL, the command invokes the Windows totex executable with `--wsl` and the
distribution's Codex home. Registration prepares the Windows curl bridge and
updates Codex's configuration in that distribution. No manual bridge creation
is needed. Preparing or copying the command does not register Codex; only running
it changes Codex's settings. SSH terminals cannot reach the local listener and
show an unsupported-environment error. Legacy `.totex/settings.json` files are
left intact, but their `mcp` value no longer overrides the app-wide switch.

Call `terminal` to set the current terminal's work title and reported state.
Describe the user-requested target, concrete action and current phase in the
user's language. For example:

```json
{ "title": "サイドバーから要約欄を削除中", "status": "running" }
```

Omitted fields remain unchanged; `{}` reads the current values. An empty title
clears it; `unknown` clears the reported status. Titles allow 120 characters.
Status accepts `unknown`, `running`, `permission`, `stopped`, `success` or `failure`.
Update when work starts, the user's request or work phase changes, and work ends.
For example, change the title to “要約欄の削除を検証中” during verification and
“要約欄を削除済み” only after completion. Keep distinguishing context first;
generic labels such as “情報を表示” do not describe the user's task.
The selected terminal's right sidebar header shows folder name, terminal number,
status icon and work title in that order. There are no separate name, summary or
update-time rows. Text shares one size and follows the text-size setting. Long
folder names and titles truncate with full text in tooltips. Running uses an
animated SVG; reduced motion keeps it static. Other status icons are static.
Closing the sidebar pauses reads; reopening it fetches current data.
The UI reads CLI screen and foreground-process state once a second, independently
of the optional monitor, and prefers that state over the MCP report. An idle agent
process does not count as running work. When CLI state is unavailable, the report
supplies the status; the status tooltip identifies the source. CLI recognition
depends on the existing prompt/screen detectors and is not a guarantee for every
CLI or remote environment.

These updates use the same conversation identity checks as `canvas`, but belong
to the individual terminal even when several terminals share a canvas. Reports
survive reopening the window while the terminal service runs; ending the terminal
or stopping MCP clears them. Existing legacy `report` calls remain accepted.
Adding this tool requires updating the persistent service as well as the frontend;
a frontend reload alone cannot expose it to an already connected agent.

Call `canvas` with `{}` to read `{ id, revision, panes }`. Merge the desired
changes with the returned panes, then submit the complete array with the revision
you read. For example, when the current revision is 7:

```json
{
  "revision": 7,
  "panes": [
    {
      "id": "preview",
      "kind": "iframe",
      "url": "http://localhost:3000",
      "title": "Development preview"
    },
    {
      "id": "screenshot",
      "kind": "image",
      "src": "/tmp/checkout.png",
      "title": "Playwright screenshot"
    },
    {
      "id": "source",
      "kind": "file",
      "path": "src/App.tsx"
    }
  ]
}
```

This replaces the complete layout; include existing panes that should remain.
A stale revision is rejected, so read again and merge instead of overwriting
the user's intervening additions or removals. Keep pane IDs stable when updating
content to retain the corresponding editor or iframe instance. Supplying
`"panes": []` clears the canvas.

Supported pane kinds are `iframe` (`url`), `image` (`src`), `video` / `audio` (`src`), `file` (`path`),
`code` (`text`, optional `language`), `markdown` (`text`), and `empty`. Every pane
requires a unique `id` and may have a `title`. A canvas accepts at most 32 panes
and 200 KiB of inline content; use file paths for larger documents.

File panes accept `"view": "text"` or `"view": "preview"`; omitting `view` uses
the format's default. Video, audio and file panes accept a `playback` object:

```json
{
  "id": "demo-clip",
  "kind": "video",
  "src": "http://localhost:3000/demo.mp4",
  "playback": { "start": 12, "end": 28, "position": 16, "playing": true }
}
```

Times are nonnegative seconds. `start` defaults to 0, `end` must follow `start`,
and `position` must be inside any supplied bounds. Duration clamps the interval
once metadata loads. The player stops at `end`; playing again starts that
interval again. `playing` requests play/pause, while omitting it leaves playback
under the viewer's control. An unchanged playback request does not seek again
when another pane updates. Playback fields describe requested controls, not a
live playback-status feed. Browser autoplay restrictions may require the
player's Play button.

The native player controls provide seeking, volume and fullscreen for video.
The right-click menu's **Playback range** opens position/start/end fields, and applying them
updates the terminal's canvas so the agent can read the chosen interval. Switching
terminals pauses hidden video/audio players and preserves their positions.

Recognized images include PNG/APNG, JPEG, GIF, WebP, BMP, ICO, AVIF and SVG.
Video containers include MP4/M4V, MOV, WebM and OGV; audio includes MP3, M4A, AAC,
OGG/OGA/Opus, WAV and FLAC. Actual decoding depends on the platform WebView and
the file's codec; unsupported media shows an error. No transcoding is performed.

Local media uses Tauri's asset protocol with permission for the exact selected
file, allowing browser range requests without the document reader's 16 MiB
limit. OS-accessible WSL paths use the same route. SSH and other remote-only
paths retain the bounded file reader; serve larger remote media over HTTP(S).
HTTP media must support byte ranges for reliable seeking.

Images can use HTTP(S) URLs or screenshot files produced by Playwright. File and
local image/video/audio paths are resolved against the terminal's starting directory and
host. The service reuses `Host` to resolve relative paths and POSIX absolute
paths for local, WSL and SSH sessions: `/tmp/checkout.png` in a WSL terminal
refers to that distro's file, and in an SSH terminal to the remote host's file.
Explicit Windows, UNC and SSH paths retain their specified host.

An HTTP(S) iframe runs the served application's JavaScript, modules, API calls
and origin storage. Its URL must be reachable from the app's WebView. A
scriptless wrapper applies a CSP that limits frame navigation to the submitted
origin and keeps the app's native bridge out of the served page. Some sites deny
embedding through their own headers; use a Playwright screenshot image for those
pages. Iframe runtime state survives terminal switching, not a full reload.

In the desktop window, local page failures use the selected theme and show the
available reason, URL, reload and browser actions. Connection refusal, timeout,
HTTP errors and blocked embedding are distinguished. The check uses GET headers
without reading the body or forwarding browser credentials; failed checks stay
on the error surface. Loading and subsequent frame reloads repeat the check, and
unavailable servers are retried up to 30 times. Changing the theme updates
the wrapper without reloading the served application. Updating this diagnostic
requires rebuilding the native window.

## Implementation and checks

`src/canvas/Canvas.tsx` renders the terminal canvases; `useCanvases.ts` synchronizes
revisioned state with the service and guards edited files. `RightSidebar.tsx`
owns the terminal index and single terminal views.
`src-tauri/persistent/src/door/canvas.rs` owns the MCP tool and canonical canvas
state; native `canvas_read` and `canvas_write` commands connect the window to it.
The sidebar layout cards use `canvas_snapshot` to crop pixels from the existing
webview. This includes live iframe state without running duplicate pages. The
images are inert; only card arrangement and removal controls receive input.
Snapshots refresh while the sidebar is visible and remain in memory.
While a canvas boundary is dragged, its miniature keeps the previous image and
geometry; both resume updating after the gesture so capture and sidebar rendering
do not compete with the pages being resized.
The refresh button beside the sidebar trash reloads the current canvas's contents
after saving edited files. A failed save keeps every page mounted; refreshing keeps
the layout and other canvases intact. The trash uses a filled button and an opening
lid during a drop, without changing its bounds or the surrounding layout.

This change requires rebuilding the native app and persistent terminal service.
A frontend-only reload cannot add the MCP tool to an already running old service.
The registration-command UI and bridge preparation live in the window; they add
no persistent-service operation. Installing these alone requires updating the
native window, while adding the canvas tool requires the service update above.

The iframe context-menu bridge is a window initialization script, including in
nested frames. Only canvas previews participate; messages must come from a direct
child frame, and hidden panes cannot open menus. Local HTML retains its opaque
origin, sanitization and `script-src 'none'` policy. Its sandbox permits the native
bridge's event callbacks, while document scripts remain blocked. This bridge
requires a native window update, with no terminal-service change.

`tests/pages.browser.mjs` exports `verifyPages(page, base)` for a Playwright Page
against Vite, defaulting to `http://127.0.0.1:18422`. It uses real React, xterm,
editors and frames with native IPC and a served application fixture. It covers
iframe JS/API/storage retention, terminal switching, held-key canvas controls,
file dropping and opening, failed-save protection, agent code/image updates and
terminal startup without duplicate views. `verifyTerminalPanes` and
`verifyMixedPages` remain available as focused subsets.

`tests/terminalRendering.browser.mjs` checks screenshot pixels after repeated
switches, output received while hidden and alternate-screen TUI use. It verifies
that the same terminal and DOM remain attached with no extra PTY resize, attach
or input calls. The resize and scroll browser suites cover actual size changes
and scrollback separately.

`tests/canvasExpand.browser.mjs` verifies overlay sizing, retained unsaved editors,
iframe runtime and video playback, dismissal, nested menus and terminal switches.

`tests/canvasMedia.browser.mjs` exercises real WebM decoding through served and
local-file routes, text preview choices, draft protection and playback position
across terminal switching. `tests/media.browser.mjs` covers the shared player's
range controls, invalid input, explicit play/pause and cleanup. The tiny
`tests/fixtures/canvas-video.webm` is two seconds of generated teal frames.

`tests/canvasContextMenu.browser.mjs` installs the window's actual frame bridge
in Chromium and checks local HTML, nested served frames, menu coordinates and
removal, inactive panes, and ordinary handlers inside the shell's frontend frame.
It also checks that preview content cannot run scripts, reach parent/native APIs
or load external resources.

`tests/mcpSetup.browser.mjs` checks the settings switch, command preparation and
copying, failure/retry, and selected-terminal changes without retaining an old
environment's command. It also covers a fixed-port startup error and retry.
Native setup tests cover registration, shell quoting, preserved Codex settings,
and terminal routing through Codex thread identity.

The terminal ordering, input and context-menu browser checks cover insertion,
renumbering, long IME composition, URL/path actions and retained terminal state.
`tests/canvasHidden.browser.mjs` covers hide/show menus and drags, the full-width
strip, empty-layout restoration, edge placement, cancellation and retained content.
`tests/canvasOwnership.browser.mjs` covers pre-insertion URL checks, browser failure,
terminal attribution, blue edges, neutral legacy cards, geometry and retained frames.
`tests/canvasLayoutActions.browser.mjs` covers stable split removal, resized tracks,
sibling groups, animation and reduced motion, path/copy menus, browser opening,
folder selection beyond the first batch of rows, stable highlights and failures.
`tests/terminalInfo.browser.mjs` covers contextual work titles, animated status
icons and reduced motion, automatic CLI state and reported fallback, hidden-sidebar
refresh, failure recovery, plain-text rendering and retained terminal identity/focus.
Native door tests cover metadata
validation, partial updates, legacy compatibility and conversation isolation.
`tests/canvasDrop.browser.mjs` covers preview boundaries and application uploads;
`tests/canvasResize.browser.mjs` covers pointer/keyboard resizing and cleanup.
`tests/browserCanvas.browser.mjs` verifies the separate browser entry, pinned
canvas updates, interactive applications and guarded file saves.
