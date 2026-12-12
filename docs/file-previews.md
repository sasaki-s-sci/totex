# File previews

Double-click an HTML or HTM file to open its preview. In the explorer or on the
HTML pane, right-click and choose **Open as text** or **Open as previewer**.
Markdown and SVG open as text. Ctrl/Cmd+Shift+V switches the focused file's view.
CSV/TSV and supported binary formats open rendered.

Text files show line numbers in the left margin. Each number marks the first
display row of its source line, including empty lines. Markdown source also
supports the following editing keys.

| Keys | Action |
| --- | --- |
| Enter | Continue a bullet, numbered list, task list or quote. Enter again on an empty item to leave it. |
| Enter after an opening code fence | Insert its closing fence and place the caret inside the block. |
| Tab / Shift+Tab | Indent or outdent a list item or a selection of lines. |
| Ctrl/Cmd+B, Ctrl/Cmd+I, Ctrl/Cmd+E | Toggle bold, italic or inline code around the selection. |
| Ctrl/Cmd+K | Insert a link. With text selected, type the URL immediately. |

Shift+Enter inserts a plain line break. Editing shortcuts use the same undo,
redo and save commands as ordinary typing.

| Formats | Preview |
| --- | --- |
| PNG/APNG, JPEG/JFIF, GIF, WebP, BMP, ICO, AVIF | Webview image decoder |
| SVG | Image preview beside editable source |
| Markdown (`md`, `markdown`, `mdx`) | Sanitized Markdown; MDX components are not executed |
| PDF | Continuous scrolling with selectable text, previous/next buttons and zoom |
| DXF | dxf-viewer |
| MP4/M4V, MOV, WebM | Native video controls |
| MP3, M4A, AAC, OGG/OGA/Opus, WAV, FLAC | Native audio controls |
| HTML/HTM | Interactive page with JavaScript, styles, links, forms and HTML drag and drop |
| CSV/TSV | Read-only table with sorting, filtering and pagination |
| GLB, glTF, STL, OBJ, PLY, FBX, 3MF, COLLADA (DAE) | Three.js with rotation, zoom, pan and fit |
| EPUB | epub.js with table of contents and page navigation |

Media playback depends on the codecs available in the operating system/webview.
Recognizing a container does not guarantee that every codec within it can play.
Playback never starts automatically and stops when its preview unmounts.

Binary previews are limited to 16 MiB per file. Larger files are refused rather
than streamed. Reads remain bounded if a file grows while opening. Text previews
use the first 64 KiB and show a truncation notice when incomplete.

Local HTML opens on its own loopback origin. The WebView runs the document's
scripts and handles drag and drop inside the page. Relative script, CSS, font and
media URLs resolve beneath the document's directory. The local preview serves
up to 16 MiB per file. A web application with its own HTTP endpoints can open
directly by URL. Browser-origin rules and the site's embedding policy still apply.

## Following the file

Every file page follows its file, whatever it draws. A change in the file's folder
is answered by a stat (`stat_file`); the file is read again only when its size or
modification time moved, so a PDF or picture is not re-read for a sibling's change.
Returning to the window looks again, for changes a watcher missed.
Choose **Reload page** from the file pane's menu to reread it even if its size
and modification time are unchanged. The pane first saves any edits and stays
open with its draft if saving fails.

A text page merges a change made elsewhere into what was typed and not yet saved.
When both changed the same place, the header shows **Conflict** and the page stops
following: further changes on disk leave it alone, and it is neither saved on its
own nor on blur, close, move or pin. **Save over** writes it over the file;
**Open beside** opens the file as it now stands in a second page to compare against.
The conflict clears once the page and the file agree.

When the file is deleted, the header shows **Deleted**. **Save** writes the page
back to the same path (pages holding only bytes, such as PDF, cannot), and
**Close** closes it without writing. Nothing is saved on its own meanwhile.
`tests/fileFollow.browser.mjs` drives these against the real Window with IPC mocked.

## Tables

CSV/TSV open as tables; Native still exposes the source text. Column headings
cycle through ascending, descending and original order. Numeric cells sort
numerically and text uses natural ordering; empty cells stay last. The first
row can be toggled between headings and data. Filtering searches all loaded
cells, and pagination shows 100 rows at a time. Neither operation changes the file.

The text read limit still applies: sorting and filtering cover only the loaded
64 KiB. Additional parser limits are 10,001 records, 100 columns and 20,000
characters per cell. A notice identifies partial or malformed input.

## Models

Double-click a model in the explorer or drop it onto the canvas. Drag to rotate
and right-drag to pan. Scroll to zoom or hold Ctrl/Cmd and press + or −.
Choose **Fit to view** or press Ctrl/Cmd+0 to restore the initial view.
Double-click the model or press Enter while it has focus to expand the pane.
Press Esc to return.

- GLB and glTF 2.0 can use embedded data or local `.bin` and image files within
  the model directory. Unix, Windows and WSL paths are supported. Remote URLs
  and paths outside the directory are blocked. Draco, meshopt and Basis
  compression decoders are unavailable.
- STL and OBJ show geometry. External OBJ material libraries (`.mtl`) are skipped.
- ASCII and binary PLY support triangle and quad meshes, point clouds and
  vertex colours.
- FBX (ASCII or binary), 3MF and COLLADA (`.dae`) use embedded resources.
  The viewer skips external textures.

The viewer requires WebGL and displays a static model. The 16 MiB file limit
also applies to text-based models. Geometry, texture and decompression limits
can prevent complex models from opening even when the file is small.

## Books

EPUB uses the book's styles and internal resources. It provides a table of
contents and previous/next controls. Scripts, remote resources and navigation
outside the book are blocked. Encrypted/DRM books are unsupported. ZIP processing
limits each entry to 8 MiB, total expansion to 64 MiB, and entries to 2,048.

## Excluded formats

Office, ZIP browsing, HEIC/HEIF, TIFF, RAW, PSD/AI, DWG/STEP and legacy formats such
as EPS/RAR are out of scope for this expansion.
