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
    fontFamily: system-ui, "Segoe UI", "Hiragino Sans", "Noto Sans JP", sans-serif
    fontSize: 13px
    fontWeight: 400
  label:
    fontFamily: system-ui, "Segoe UI", "Hiragino Sans", "Noto Sans JP", sans-serif
    fontSize: 12px
    fontWeight: 400
  caption:
    fontFamily: system-ui, "Segoe UI", "Hiragino Sans", "Noto Sans JP", sans-serif
    fontSize: 11px
    fontWeight: 400
  button:
    fontFamily: system-ui, "Segoe UI", "Hiragino Sans", "Noto Sans JP", sans-serif
    fontSize: 13px
    fontWeight: 600
    lineHeight: 1.75
  code:
    fontFamily: ui-monospace, "Cascadia Mono", Consolas, monospace
    fontSize: 13px
    lineHeight: 1.6
  terminal:
    fontFamily: ui-monospace, "Cascadia Mono", Consolas, monospace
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

The center is a continuous evidence surface. Content fills each pane; straight separators define its bounds. A compact central tab header groups a folder path with its numbered terminals; each tab controls one shared evidence canvas.

Preserve the surrounding explorer and the existing color, style, and effects settings. These rules describe the desktop canvas and terminal area; rendered pages, images, and documents retain their own content styling.

**Key Characteristics:**

- Full-area canvas with straight separators.
- Canvas tabs above the center, with terminal navigation inside each tab.
- Theme-bound colors in light and dark modes.
- Visible keyboard focus, a left-sidebar expand control in the header, and pane controls in the context menu.

## Colors

The frontmatter records the shipped Neon palette's light and dark values. Runtime appearance remains controlled by the selected theme, with `src/theme/index.ts` mapping declarations to MUI variables. Use those variables in application CSS; the recorded defaults do not replace user theme choices.

- **Primary:** `primary-*` identifies focused panes, keyboard offers, and the current terminal through `--mui-palette-primary-main`.
- **Neutral:** `ground-*` fills the canvas, sidebar, and terminal; `surface-*` belongs to theme-managed surfaces. `edge-*` divides regions. `ink-*` and `ink-muted-*` distinguish content from secondary labels.
- **Error:** `error-*` identifies failed loads, invalid input, and file status through the existing error role.

Hover and current-item backgrounds use `--mui-palette-action-hover` and `--mui-palette-action-selected`. Preserve the terminal's selected ANSI palette. The sidecar's tonal strips are preview metadata, not additional UI colors.

## Typography

Use the style layer's UI family for controls and labels and its monospace family for code and terminals. The frontmatter records the default families and the sizes explicitly used by this surface. The theme's base UI size is configurable; MUI components keep their existing variant sizing.

Use `body` for collected URLs and `caption` for folder paths in the canvas header; terminal numbers are (11px). Canvas tabs keep the same background and label colors in every selection and hover state. Indicate the active canvas with a primary bottom edge. Terminal numbers have no fills or enclosing outlines; the current number uses primary text and a subtle glow, and keyboard focus adds an underline. Close buttons use outlines for hover and keyboard focus; folder labels and + actions show outlines only for keyboard focus. MUI text actions use the existing `button` role with sentence case. Code uses `code`; the terminal starts at `terminal` size and follows its existing zoom setting. There is no application display-heading role in the canvas shell.

## Layout

The canvas occupies the entire center between the existing explorer and the right sidebar. Its equal-fraction grid adapts to pane count and the available aspect ratio; the last pane spans any remaining columns. Use the separator spacing as the grid gap, with no outer gutter. Images contain themselves within their pane; web pages fill it; code and documents scroll within it.

The right sidebar retains its resizable width, initially (420px), capped at (40vw), with a CSS minimum of (180px). Its header has a collapse control on the left and the existing window controls on the right. The central header shares its height and has one tab per canvas. Arrange the folder label, terminal numbers, add-terminal button and close button in that order on one vertically centered row, entirely within the header. Use the last folder name, adding only enough parents to distinguish different paths with the same name. Multiple canvases of the same folder keep the same label, and the full path remains available on hover. A separate + offers known folders for new canvases, including another canvas for the same folder. Leave at least (64px) of blank header space for window dragging and file drops. Overflowing tabs scroll horizontally. Terminal numbers run consecutively across all tabs in their displayed order. Ctrl+Up moves to a higher terminal number and Ctrl+Down to a lower number across canvases, wrapping at the ends; Ctrl+Left/Right switches canvases. Ctrl+digits selects the matching terminal and canvas; hold Ctrl while entering a multiple-digit number.

Holding Ctrl+Shift highlights the new-canvas + and offers known folders, starting with the current folder. Up/Down move through the folder choices. Left/Right dismiss the offer and select an existing canvas, using its active bottom edge and returning focus to its terminal. Ctrl+Shift+A creates a separate canvas in the offered or current folder; Enter also accepts an offer. Ctrl+Shift+X closes the selected canvas and all its terminals after saving edited files. Ctrl+A adds a terminal to the current canvas, even when it has no terminals. Releasing either modifier or pressing Escape cancels the offer and restores focus. The offer does not take input focus until Up/Down navigation, so existing copy/paste chords still reach the terminal; text editors keep their own selection shortcuts.

The supported composition is desktop. The reviewed widths are (900px), (1250px), and (1440px); these are verification sizes, not CSS breakpoints. Keep the continuous grid calculation instead of introducing a mobile layout. Collected URL cards and documents use content padding; code uses its existing padding (20px). Empty panes have no instruction text or input fields.

## Elevation & Depth

Canvas panes have no shadows; the right sidebar keeps its window controls. One-pixel dividers and theme backgrounds establish boundaries. Keep existing theme effects and MUI overlays under their current settings; the canvas adds no elevation, blur, or motion. The left-sidebar expand button occupies the leftmost cell in the central header when that sidebar is closed, with a vertical divider separating it from the tabs. Pane actions stay in the context menu and never reserve space over the content.

## Shapes

Canvas panes and separators are square and flush. Canvas tabs use square borders and a primary bottom edge for the active tab. Existing form controls retain the selected theme radius, represented by `control-default` for the default style. Do not apply the canvas's square geometry to the preserved explorer or unrelated settings controls.

## Components

- **Evidence pane:** content reaches its bounds. Panes inserted by the selected terminal use a 2px inset primary-blue outline. The same attribution appears on layout previews and as a blue border on hidden items and collected URL cards. Switching terminals changes only the cue, retaining geometry and mounted content; unknown insertion owners remain neutral. Keyboard focus and held selection use an inset primary outline (2px), with no change to layout. Holding Ctrl+Space exposes selection; release returns focus to the terminal.
- **Context menu:** right-click empty pages for add/remove actions. Occupied pages keep their own right-click behavior without Canvas options. The desktop app and its frames suppress browser menus while retaining custom menus. Shift+F10 after pane selection retains pane actions, including the media range popover. There are no title tabs, view choosers, hover toolbars or path fields.
- **Canvas header:** the left-sidebar expand button comes first when that sidebar is closed, followed by one tab per canvas, each containing a folder path and its terminals. Switching terminals preserves content and live frames. Closing the final terminal leaves its canvas available for files or another terminal. Terminal navigation stays in the canvas tabs. The per-tab + and close controls appear on tab hover or keyboard focus; the new-canvas + appears on header hover, keyboard focus or while its chooser is open. Keep their reserved space so labels do not shift, and keep controls visible on devices without hover.
- **Layout map:** each card contains a scaled snapshot of its displayed pane with a small caption. Capture the existing webview so embedded apps retain their state and never run twice. Preview pixels are passive; the card retains focus, keyboard arrangement and drag-to-trash behavior. Right-click or Shift+F10 shows the full path/URL with a copy icon at the right edge, followed by open, remove and hide. Open launches URLs in the browser and selects files in the left folder sidebar. Highlights use inset outlines or backgrounds without changing box dimensions. A permanent 32px strip beneath the map spans the full folder-column width independently of the preview frame and holds hidden resources in hiding order, with a 14px format or web icon and at most three characters followed by an ellipsis. Full names remain in accessible labels and tooltips. Clicking an item restores its pane; its context menu also supports open, show, remove and copy. Drag a preview into the strip to hide it, or drag an item back into the map to show it, with split previews on edge drops. Escape cancels either gesture. The strip scrolls horizontally and stays present when empty. Hiding retains mounted editors and web pages while visible panes fill the space; hidden choices survive restart. Refresh previews only while the sidebar is visible, and retain the caption if capture is unavailable.
- **Pane removal:** preserve the existing split tree and divider proportions. The sibling pane or sibling group expands into the removed branch; other branches stay in place. Animate only changed survivors from their previous bounds to their new bounds with a 300ms transform and `cubic-bezier(0.16, 1, 0.3, 1)`, in both the canvas and its miniature. Do not remount live content. Reduced motion applies the final layout immediately.
- **Right terminal header:** use four fields in order: folder base name, terminal shortcut number, status icon, agent-supplied work title. Keep the full folder path and full title in tooltips. Limit the folder to a quarter of the label area; number and icon retain their widths, while the title takes the remaining space and truncates. Text uses the same 11px size scaled by the existing card-text setting. Reuse the monitor SVG states: loading and running rotate, other states remain static, and reduced motion disables rotation. The icon's accessible label names the state; its tooltip also identifies the source. The title describes the user-requested target, concrete action and current phase, such as “サイドバーから要約欄を削除中”. Do not add separate name, summary or update-time rows. Show the icon only for a coding CLI, using its lifecycle API events. Unknown indicates no API state, and regular shell commands have no status icon. Do not infer status from terminal text or fall back to model reports. Updates retain the terminal instance and input focus.
- **MCP setup:** keep the enable switch in Settings → Canvas. When enabled, show the selected terminal's environment once, followed by separate Codex, Claude Code and OpenCode sections. Each section pairs an agent heading and copy action above a selectable command. Omit the introductory setup paragraph. Wrap long commands within the settings width; loading, fixed-port startup errors, preparation errors and copy failures remain inline with retry actions.
- **Empty canvas:** group collected URLs by their terminal, in the same order and with the same numbers as the canvas header. Each group has a compact terminal label and bordered cards, with the command on the top edge and the URL below. Cards wrap into columns when space allows; long commands and URLs wrap within each card. Omit an overall section heading and operation hints. Left-click opens the URL in the canvas; right-click or Shift+F10 offers the terminal's same canvas, browser and copy actions. With no URLs, leave the canvas blank. Files arrive through explorer double click, drag and drop, or MCP.
- **URL opening:** in the native window, check embedding before inserting a pane. A restrictive frame policy or a redirect outside the embedded frame’s allowed origin opens the external browser and leaves the canvas unchanged, including on browser-launch failure. Other diagnostic failures keep the existing embedded-page behavior.
- **Local page failure:** use the current theme's canvas background and text colors, with a readable connection, HTTP, embedding or diagnostic failure reason, the URL, and reload/browser actions. Show available technical details in secondary monospace text. The frame wrapper follows theme changes without reloading the served application.
- **Evidence content:** image, file, code, document, and live-page renderers keep their established content behavior. Ctrl+plus/minus changes only the focused resource or terminal, with Ctrl+0 restoring its initial scale. Collected URLs, Markdown links and terminal links open embedded pages in their owning canvas. External browser opening remains an explicit action.

## Do's and Don'ts

### Do:

- Do fill the available center with evidence panes and use the existing divider token between them.
- Do use theme variables for application surfaces, text, selection, and errors.
- Do preserve the explorer and existing window controls.
- Do keep pane controls in the context menu while preserving keyboard shortcuts.

### Don't:

- Don't restore card shells around evidence panes, pane titles, tabs, toolbars, path fields or terminal summaries in the center. Collected URL buttons in empty panes use the card treatment described above.
- Don't add rounded corners, shadows, or outer gutters to canvas panes.
- Don't treat embedded content colors or headings as application design tokens.
- Don't turn canvas selection into a persistent navigation mode after Ctrl+Space is released.
