# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Product Purpose

totex is a desktop workspace for working with agents in terminals. Each tab owns one canvas associated with one folder and any number of terminals. Terminals in a canvas share its evidence: screenshots, files, code, documents, and explicitly embedded agent previews. The same folder can have several independent canvas tabs.

## Operating Context

The user wants to work through conversation and keyboard shortcuts without moving the pointer. Agents supply evidence through totex's authenticated MCP endpoint, with each Codex thread mapped to its terminal's canvas, including screenshots captured with Playwright.

The persistent core owns PTYs, retained output, opaque documents and the socket used to reconnect. MCP, canvas state rules, agent lifecycle integration, observation, updates and WSL/SSH launch policy live in replaceable application services. Updates to those services are program patches: the window and MCP endpoint reopen while terminal processes, credentials, canvas contents and pending approvals survive. Only changes to the core or its compiled dependencies require a minor release and replace running terminals.

## Capabilities and Constraints

- The central header matches the sidebar height. When the left sidebar is closed, its expand button occupies a separate leading cell divided from the canvas tabs by a vertical line. Each canvas tab grows to fit its folder label, terminal numbers, add-terminal button and close button on one centered row. The tab row scrolls horizontally when needed. Show only the last folder name unless different paths share it; then include just enough parents to distinguish them. The surface below is divided by straight lines. Empty panes stay blank until content is opened. Add/remove and media range controls open from the context menu.
- The right sidebar header contains a collapse button at its left and window controls at its right. Terminal numbers run consecutively across all canvas tabs in their displayed order. Ctrl+Up moves to a higher terminal number and Ctrl+Down to a lower number across canvases, wrapping at the ends; Ctrl+Left/Right switches canvas tabs. Ctrl+digits selects the numbered terminal, including multiple digits while Ctrl is held. The tab row's + chooses a folder for a new canvas; each tab's + adds a terminal. The + and close controls appear on hover or keyboard focus, retaining their layout space; the new-canvas + also stays visible while its chooser is open. Empty header space accepts file drops and window dragging. Closing the last terminal retains the canvas.
- Hold Ctrl+Tab to highlight a pane. Arrow keys move the highlight between adjacent panes, X removes the selected pane after saving edits, and A adds an empty pane. Releasing either key returns focus to the terminal. Removing a pane never deletes its source file.
- Holding Ctrl+Shift offers folders for a new canvas. Up/Down choose a folder; Left/Right dismiss the offer and select an existing canvas. Ctrl+Shift+A creates a canvas in the offered or current folder, and Ctrl+Shift+X closes the current canvas and all its terminals after saving edited files. Enter also accepts a folder offer; releasing the chord or pressing Escape cancels the offer. Ctrl+A adds a terminal to the current canvas, including an empty one. Text editors retain their selection shortcuts, and copy/paste keeps its input until Up/Down enters the chooser.
- Files open on double click or a drop into an empty pane. A drop in the center of an occupied pane keeps its content and passes files to an embedded application when it accepts uploads. Dropping at an edge adds a page with a split preview. Existing file editing safeguards remain.
- Right click opens Canvas options only on empty pages. Browser menus are suppressed throughout the desktop app and its frames; custom context menus remain available. Occupied pages keep their own context-menu behavior; the existing Shift+F10 menu remains available when the pane is focused.
- URL clicks and URL input check embedding before creating a page in the native window. A rejected frame policy or blocked redirect opens the browser without changing the canvas. Embeddable URLs open pages in their owning canvas, filling an empty pane or adding one without replacing existing content. A terminal URL’s context menu offers canvas, browser and copy actions. Local page failures follow the selected theme and show available reasons with reload and browser actions. Embedded pages remain isolated from native app commands. Ctrl+plus/minus zooms the focused resource or terminal; Ctrl+0 resets its zoom.
- Removing a pane expands its sibling into the freed space. The other splits keep their sizes. A blue edge marks panes inserted by the selected terminal. Switching canvases makes the incoming canvas and terminal slide horizontally. Within one canvas, switching terminals moves the terminal vertically. Both transitions respect reduced motion.
- Launching totex starts MCP on a fixed loopback port. Settings groups Codex, Claude Code and OpenCode registration commands by environment, including WSL. Codex starts normally, including with its shared daemon, and terminals in the same canvas share its panes and revision, while other tabs remain independent. Codex canvas calls require conversation metadata even through legacy per-terminal URLs; missing identities or an identity belonging to another terminal are rejected instead of using inherited environment credentials. Claude Code and OpenCode use a terminal-scoped stdio relay, with a separate CLI process per terminal.

The MCP `terminal` tool reads and updates a per-terminal work title and reported state. Codex and Claude Code lifecycle hooks and the OpenCode 1.x plugin API supply loading, running, asking, idle, stopped and failed states without enabling the optional observer. Notifications are scoped to the terminal and conversation.

## Brand Commitments

Preserve the application's theme and surrounding explorer. Replace the center's card styling with an edge-to-edge surface and straight separators.
