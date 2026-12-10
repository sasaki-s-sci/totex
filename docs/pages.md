# Terminal canvases

Each canvas tab belongs to a folder and can contain several terminals that share
its panes. The center displays the selected canvas, filling the available area
with panes separated by straight lines. The header shows canvas names and terminal
numbers. Each tab grows to fit its terminal buttons, and the tab row scrolls
horizontally when needed. The right sidebar displays the selected terminal's output and chat input.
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

Switching canvases moves the incoming canvas and terminal horizontally in tab
order. Switching terminals within one canvas moves the terminal vertically and
keeps the canvas in place. Reduced motion makes both switches immediate.
Each terminal keeps one xterm instance and its DOM renderer. Returning to it redraws the current
buffer without changing the PTY size or asking the application to redraw. Inactive
canvases remain mounted, so an iframe's DOM, JavaScript state and scroll position
survive a terminal switch. A full page reload or replacing the iframe URL can
reload that application.

Drag a boundary between canvas panes to change their relative widths or heights.
The proportions are retained per terminal. Focus a boundary and use arrow keys
for keyboard resizing; Escape cancels a drag.

Panes hidden in an earlier version are visible in the main canvas after updating.

Removing a pane preserves the current splits and resized divider proportions.
Its sibling pane or sibling group fills the removed branch; other branches stay
in place. The canvas animates the expansion for 300ms, or apply it
immediately when reduced motion is enabled. Live content remains mounted.

While Ctrl+Tab is held, a short accent mark identifies panes inserted by the
selected terminal. Switching terminals preserves layout and live content. The service
assigns each new pane's `terminalId` from the authenticated writing terminal and
keeps it through later edits and rearrangements. Supplied attribution cannot
replace the stored owner. Old cards with no recorded owner remain neutral.
This requires updating the terminal service as well as the frontend.

In the native window, opening a terminal link or entering a URL checks the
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
| Select a canvas pane | Hold Ctrl+Tab and use the arrows |
| Zoom the selected pane in, out or back to 100% | Hold Ctrl+Tab and press +, − or 0 |
| Add an empty pane | Ctrl+A while holding Ctrl+Tab |
| Remove the selected pane | Ctrl+X while holding Ctrl+Tab |
| Open the selected pane's menu | Shift+F10 or the Context Menu key |
| Resume typing in the terminal | Release Tab or Ctrl |
| Toggle a focused text file's raw/preview view | Ctrl+Shift+V |

While Ctrl+Tab is held, the selected pane has a tinted overlay and an inset border.
Arrow keys move the highlight to the neighboring pane in that direction.
Releasing either key returns focus to the current terminal. Removing a pane removes its display, not its
source file. An edited file must save successfully before its pane or terminal
can be closed. Right-click a pane to see its file name and path (or served URL),
**Expand**, **Add pane** and **Remove pane**. **Open URL** supplies a borderless
address field; clicking a terminal URL opens it in that terminal's canvas.
Terminal URLs have canvas, browser and copy actions in their context menu.
Terminal file paths also offer Open and Copy. Empty panes stay blank until content
is explicitly opened or added.

**Expand** opens the existing file or preview in an overlay. Its editor, iframe
and media player remain mounted in place, retaining drafts, application state and
playback position. Close the overlay to return to the grid; switching terminals
also closes it. Expansion does not change the canvas layout stored through MCP.
Escape closes it when focus is in the canvas document; inside an embedded
application, use the overlay's **Close** button.

Local HTML can handle its own context menu. An unhandled right-click opens the
file pane's menu. Served applications handle their own right-clicks. Left clicks,
scrolling, selection and application input keep their normal behavior. From the terminal, Ctrl+Tab
and Shift+F10 also open the selected pane's menu. A menu opened during held
selection remains usable after releasing the chord.

Double-click an explorer file to open it in the current terminal's canvas. Drag
a file onto an empty pane to fill it, or onto a pane's edge to add a pane beside
it. A drop in the middle of a running web application belongs to its upload
handler. On Windows, WebView2 delivers OS file drops and HTML drag events directly
to the web page. On platforms where the window handles an OS file drop, and for
drags from the explorer, the window forwards file bytes to the page. Applications
that require a trusted browser event can reject that forwarding.
Agents supply URLs and paths through MCP; there is no canvas path
input. Editor shortcuts keep their normal text-editing behavior.
The center's top strip moves the native window when dragged. It has no permanent
line and becomes visible only on hover; file dropping remains available below it.

HTML and HTM files open in preview. Their file and pane menus offer **Open as
text** and **Open as previewer**. View selection is also available through MCP
or Ctrl+Shift+V on the focused file. Text files wrap by default, with source line
numbers and change markers on the left. Markdown source supports list continuation,
fenced code blocks and formatting shortcuts. Preview renders Markdown, HTML, SVG, CSV
and TSV; other text remains a literal, read-only reading. Switching saves the
draft first and stays in the editor if saving fails. Local HTML previews run on
their own origin and support interactive scripts and relative web assets.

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

Totex serves MCP at `127.0.0.1:26374`. The MCP switch at the top of Settings applies to every folder. It is on by default for new settings. Turning it off stops the listener. If that port is already occupied, Settings shows the startup error and a retry action.

Settings checks the running service's handshake, canvas tool and status API. With **MCP** enabled, Settings shows the Codex, Claude Code and OpenCode 2.x commands for the selected terminal. Long commands scroll horizontally. The copy button copies the full command, and the link to its right opens the agent’s plugin repository. Preparing the commands records the native executable's absolute path in `~/.totex/agent-executable` in that environment. The plugin uses that file to launch the installed app, including Windows totex from WSL. SSH terminals show an unavailable message. See [the agent plugins](../plugins/totex/README.md) for installation and migration.

Codex uses a shared loopback connection. Put **Thread ID** first in Codex's `/title` picker. Totex matches the terminal title with the thread metadata on each MCP call or status event. A missing or ambiguous identity returns an error. The native app reads the shared credential from `~/.totex/mcp-token`.

Start each agent in its own totex terminal with MCP enabled. Claude Code and OpenCode 1.x use the live terminal's `TOTEX_MCP_URL` for MCP. With OpenCode 2.x (2.0.15 or later), run `opencode`. Its CLI plugin registers the session displayed in that terminal. The server plugin routes MCP calls using OpenCode's session ID, including when several terminals share a server in the same folder. Closing the client releases the registration. The install commands contain no terminal credentials.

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
scriptless wrapper allows navigation between HTTP(S) origins. The served page is
isolated from the app's native bridge. Some sites deny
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
hosts the active terminal.
`src-tauri/services/src/door/canvas.rs` owns the MCP tool and canonical canvas
state; native `canvas_read` and `canvas_write` commands connect the window to it.
**Refresh canvas pages** in the canvas context menu reloads the active canvas
after saving its edited files. A failed save keeps the pages mounted. To remove
a folder or repository, use its context menu in the left sidebar.

**Reload page** in a file pane's menu rereads that file from disk. For a served
page, the desktop window asks the embedded document to reload its current URL.
Subresources follow the server's HTTP caching rules.

This change requires rebuilding the native app and persistent terminal service.
A frontend-only reload cannot add the MCP tool to an already running old service.
The registration-command UI and bridge preparation live in the window; they add
no persistent-service operation. Installing these alone requires updating the
native window, while adding the canvas tool requires the service update above.

The iframe context-menu bridge is a window initialization script, including in
nested frames. Only canvas previews participate; messages must come from a direct
child frame, and hidden panes cannot open menus. Local HTML runs its own scripts
on a separate loopback origin. This bridge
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
It also checks page handlers and isolation from the parent. The HTML preview
browser test exercises a mouse-driven reorder, a JavaScript module, CSS and a form.

`tests/mcpSetup.browser.mjs` checks the settings switch, command preparation and
copying, failure/retry, and selected-terminal changes without retaining an old
environment's command. It also covers a fixed-port startup error and retry.
Native setup tests cover registration, shell quoting, preserved Codex settings,
and terminal routing through Codex thread identity.

The terminal ordering, input and context-menu browser checks cover insertion,
renumbering, long IME composition, URL/path actions and retained terminal state.
`tests/canvasPages.browser.mjs` checks that terminal URLs stay in the terminal
and that old URL lists are omitted when restoring and saving the workspace.
`tests/canvasHidden.browser.mjs` checks that previously hidden panes are accessible on restart.
`tests/canvasOwnership.browser.mjs` covers pre-insertion URL checks, browser failure,
terminal attribution, blue edges, neutral legacy cards, geometry and retained frames.
`tests/canvasLayoutActions.browser.mjs` covers stable split removal, resized tracks,
sibling groups, animation and reduced motion.
`tests/navigationMotion.browser.mjs` checks direction, interrupted transitions and reduced motion.
The right sidebar tests cover collapsing the terminal, retaining its input and reopening it.
Native door tests cover metadata validation, partial updates, legacy compatibility and conversation isolation.
`tests/canvasDrop.browser.mjs` covers preview boundaries and application uploads;
`tests/canvasResize.browser.mjs` covers pointer/keyboard resizing and cleanup.
`tests/browserCanvas.browser.mjs` verifies the separate browser entry, pinned
canvas updates, interactive applications and guarded file saves.
