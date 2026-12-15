---
name: totex
description: Desktop evidence canvas and terminal workspace.
colors:
  primary-light: '#1f8bff'
  primary-dark: '#43a5ff'
  ground-light: '#eef1f7'
  ground-dark: '#070a11'
  surface-light: '#ffffff'
  surface-dark: '#141a28'
  edge-light: '#d5dcea'
  edge-dark: '#242e44'
  ink-light: '#111826'
  ink-dark: '#e8edf7'
  ink-muted-light: '#5a6885'
  ink-muted-dark: '#8d9bb5'
  error-light: '#ff2d55'
  error-dark: '#ff5c78'
typography:
  body:
    fontFamily: '"Archivo Variable", "Hiragino Sans", "Yu Gothic UI", "Noto Sans JP", "Noto Sans CJK JP", system-ui, sans-serif'
    fontSize: 13px
    fontWeight: 400
  label:
    fontFamily: '"Archivo Variable", "Hiragino Sans", "Yu Gothic UI", "Noto Sans JP", "Noto Sans CJK JP", system-ui, sans-serif'
    fontSize: 12px
    fontWeight: 400
  caption:
    fontFamily: '"Archivo Variable", "Hiragino Sans", "Yu Gothic UI", "Noto Sans JP", "Noto Sans CJK JP", system-ui, sans-serif'
    fontSize: 11px
    fontWeight: 400
  button:
    fontFamily: '"Archivo Variable", "Hiragino Sans", "Yu Gothic UI", "Noto Sans JP", "Noto Sans CJK JP", system-ui, sans-serif'
    fontSize: 13px
    fontWeight: 600
    lineHeight: 1.35
  code:
    fontFamily: '"Cascadia Mono", "SFMono-Regular", Consolas, "Liberation Mono", monospace'
    fontSize: 13px
    lineHeight: 1.6
  terminal:
    fontFamily: '"Cascadia Mono", "SFMono-Regular", Consolas, "Liberation Mono", monospace'
    fontSize: 12px
rounded:
  flush: 0px
  control-default: 6px
spacing:
  separator: 1px
  compact: 4px
  tools: 6px
  small: 8px
  row: 12px
  content: 24px
components:
  canvas-pane:
    backgroundColor: '{colors.ground-light}'
    textColor: '{colors.ink-light}'
    rounded: '{rounded.flush}'
  canvas-pane-dark:
    backgroundColor: '{colors.ground-dark}'
    textColor: '{colors.ink-dark}'
    rounded: '{rounded.flush}'

---

# Design System: totex

## Overview

**Creative North Star: "Full-area evidence canvas"**

The center is a continuous evidence surface. Each pane fills its part of the shared ground. A compact central tab header groups a folder path with its numbered terminals; each tab controls one shared evidence canvas.

Preserve the surrounding explorer and the existing color, style, and effects settings. These rules describe the desktop canvas and terminal area; rendered pages, images, and documents retain their own content styling.

**Key Characteristics:**

- Full-area canvas on a single flat ground.
- Canvas tabs above the center, with terminal navigation inside each tab.
- Theme-bound colors in light and dark modes.
- Visible keyboard focus, a left-sidebar expand control in the header, and pane controls in the context menu.

## Colors

The frontmatter records the shipped Neon palette's light and dark values. Runtime appearance remains controlled by the selected theme, with `src/theme/index.ts` mapping declarations to MUI variables. Use those variables in application CSS; the recorded defaults do not replace user theme choices.

- **Primary:** `primary-*` identifies focused panes, keyboard offers, and the current terminal through `--mui-palette-primary-main`.
- **Neutral:** `ground-*` fills the header, explorer, canvas, terminal, and workspace menus. Detached cards can use `surface-*`. `ink-*` and `ink-muted-*` distinguish content from secondary labels.
- **Error:** `error-*` identifies failed loads, invalid input, and file status through the existing error role.

Neon uses its two accents for selected text, terminal numbers and interaction feedback. The window has one flat background from top to bottom.

Hover and current-item backgrounds use `--mui-palette-action-hover` and `--mui-palette-action-selected`. Preserve the terminal's selected ANSI palette. The sidecar's tonal strips are preview metadata, not additional UI colors.

## Typography

The default interface uses the bundled Archivo variable face with system Japanese fallbacks. Navigation uses its 90% width, Markdown headings use 94%, and prose uses the full width. Japanese labels and headings use proportional spacing. Explorer rows are 24px tall and pane headings are 26px tall. Terminal cells and code use the style layer’s monospace family.

Folder labels use the theme’s body size at a medium weight. Terminal numbers use smaller tabular figures. A short accent line identifies the selected terminal and an outline marks keyboard focus. Markdown uses compact headings, aligned table columns and indented monospace code on the same ground as prose. Long values wrap to fit narrow canvas panes.

## Layout

The canvas occupies the entire center between the existing explorer and the right sidebar. Its equal-fraction grid adapts to pane count and the available aspect ratio; the last pane spans any remaining columns. A one-pixel gap between panes shows the window ground. Images contain themselves within their pane; web pages fill it; code and documents scroll within it.

The folder and terminal sidebars start at 288px and 420px respectively. Dragging either inside edge can use all the remaining canvas width until the two sidebars meet. A single open sidebar can fill the window. Each sidebar scales down with the window from the width chosen by the user. Growing the window preserves the smaller widths and gives the extra space to the canvas. The main window has a minimum size of 460 × 180 logical pixels. The folder and terminal sidebars retain at least 200px and 260px respectively when saving or restoring widths. During a vertical resize, keep the terminal cursor visible unless the reader has scrolled back. Resize the terminal grid when the drag settles. The terminal sidebar header has a collapse control on the left and the existing window controls on the right. The central header shares its height and has one tab per canvas. Arrange the folder label, terminal numbers, add-terminal button and close button in that order on one vertically centered row, entirely within the header. Use the last folder name, adding only enough parents to distinguish different paths with the same name. Multiple canvases of the same folder keep the same label, and the full path remains available on hover. A separate + offers known folders for new canvases, including another canvas for the same folder. Leave at least (64px) of blank header space for window dragging and file drops. Each tab grows with its terminal buttons. Overflow scrolls the entire tab row horizontally. Terminal numbers run consecutively across all tabs in their displayed order. Ctrl+Up moves to a higher terminal number and Ctrl+Down to a lower number across canvases, wrapping at the ends; Ctrl+Left/Right switches canvases. Ctrl+digits selects the matching terminal and canvas; hold Ctrl while entering a multiple-digit number.

Holding Ctrl+Shift highlights the new-canvas + and offers known folders, starting with the current folder. Up/Down move through the folder choices. Left/Right dismiss the offer and select an existing canvas, highlighting its tab and returning focus to its terminal. Ctrl+Shift+A creates a separate canvas in the offered or current folder; Enter also accepts an offer. Ctrl+Shift+X closes the selected canvas and all its terminals after saving edited files. Ctrl+A adds a terminal to the current canvas, even when it has no terminals. Releasing either modifier or pressing Escape cancels the offer and restores focus. The offer does not take input focus until Up/Down navigation, so existing copy/paste chords still reach the terminal; text editors keep their own selection shortcuts.

The supported composition is desktop. The reviewed widths are (900px), (1250px), and (1440px); these are verification sizes, not CSS breakpoints. Keep the continuous grid calculation instead of introducing a mobile layout. Documents use content padding. Code uses its existing padding (20px). Empty panes have no instruction text or input fields.

## Elevation & Depth

Canvas panes have no shadows; the right sidebar keeps its window controls. A resize handle shows its accent line on hover, during a drag or on keyboard focus. Keep existing theme effects and MUI overlays under their current settings. A short horizontal slide follows canvas tab order. Inside one canvas, the incoming terminal slides vertically. Reduced motion makes each switch immediate. The left-sidebar expand button occupies the leftmost cell in the central header when that sidebar is closed. Pane actions stay in the context menu and never reserve space over the content.

## Shapes

Canvas panes meet flush. The three header sections share a 28px band with 24px controls centered on the same line. Text color identifies the selected canvas. Tab titles and terminal numbers keep the same type metrics and bounds during selection and focus changes. Existing form controls retain the selected theme radius, represented by `control-default` for the default style. Do not apply the canvas's square geometry to the preserved explorer or unrelated settings controls.

## Components

- **Evidence pane:** Content reaches its bounds. Ctrl+Tab immediately highlights the selected canvas pane or the empty canvas. A short accent mark at the top left identifies panes inserted by the current terminal. The + and − keys zoom the selected pane and 0 resets its zoom. Arrow keys move the selection and X removes the selected pane. Ctrl+Shift+X closes the canvas and all its terminals. Releasing the chord dismisses the overlay and returns focus to the terminal.
- **Context menu:** right-click empty pages for canvas actions. Web pages handle their own context menus. An unhandled right-click in a local HTML preview opens the file menu. Shift+F10 opens the selected pane's actions, including the media range popover.
- **Settings panel:** the gear in the left sidebar opens a floating panel below the toolbar. Drag its header to move it within the window. A 1px border uses the theme's divider color. The settings scroll when space below the header is limited. In order, show MCP, file undo steps, wheel speed, Appearance, language and version. Appearance contains the theme, colors, style and effects. The canvas and terminal continue to accept pointer and keyboard input while it is open. The gear, the panel's close button, and Escape within the panel close it. Opening Settings or its version picker refreshes the available releases. Settings pickers use a compact 30px field with a chevron and a check on the selected option. Focus uses the palette accent. Glass and Mica soften the background behind the panel and its open picker.
- **Canvas header:** the left-sidebar expand button comes first when that sidebar is closed, followed by one tab per canvas, each containing a folder path and its terminals. Switching terminals preserves content and live frames. Closing the final terminal leaves its canvas available for files or another terminal. Terminal navigation stays in the canvas tabs. The per-tab + and close controls appear on tab hover or keyboard focus; the new-canvas + appears on header hover, keyboard focus or while its chooser is open. Keep their reserved space so labels do not shift, and keep controls visible on devices without hover.
- **Pane removal:** preserve the existing split tree and divider proportions. The sibling pane or sibling group expands into the removed branch; other branches stay in place. Animate only changed survivors from their previous bounds to their new bounds with a 300ms transform and `cubic-bezier(0.16, 1, 0.3, 1)` in the canvas. Do not remount live content. Reduced motion applies the final layout immediately.
- **Right terminal header:** keep the collapse button, window drag area and window controls available. The canvas tab already identifies the folder and selected terminal.
- **MCP setup:** place Codex, Claude Code and OpenCode directly below the MCP switch. Show each agent’s name and command on one line, using the UI font for the name and the theme’s monospace font for the command. OpenCode uses the 2.x plugin command. Long commands scroll horizontally. Keep the copy button and GitHub link visible at the right edge, in that order. A successful copy changes it to a check.
- **Empty canvas:** keep unused panes blank. Files arrive through explorer double click, drag and drop, or MCP. Clicking a terminal link opens it in the terminal's canvas.
- **URL opening** uses a top-level native webview for each desktop HTTP(S) pane. Keep the site inside the canvas even if it refuses framing. The external browser opens on explicit request. Keep menus, dialogs, selection outlines and split handles accessible above native pages.
- **Local page failures** use the current theme's canvas background and text colors, with a readable connection, HTTP, redirect or diagnostic failure reason, the URL and reload/browser actions. Show available technical details in secondary monospace text.
- **Evidence content:** Image, file, code, document, and live-page renderers keep their established content behavior. Holding Ctrl+Tab and pressing plus or minus zooms the selected canvas resource. Zero resets its scale. Direct Ctrl+plus and Ctrl+minus in a terminal refit its grid and affect only that terminal. Markdown links and terminal links open pages in their owning canvas. External browser opening remains an explicit action.

## Do's and Don'ts

### Do:

- Do fill the available center with evidence panes on the common ground.
- Do use theme variables for application surfaces, text, selection, and errors.
- Do preserve the explorer and existing window controls.
- Do keep pane controls in the context menu while preserving keyboard shortcuts.

### Don't:

- Don't restore card shells around evidence panes, pane titles, tabs, toolbars, path fields or terminal summaries in the center.
- Don't add rounded corners, shadows, or outer gutters to canvas panes.
- Don't treat embedded content colors or headings as application design tokens.
- Don't turn canvas selection into a persistent navigation mode after Ctrl+Tab is released.
