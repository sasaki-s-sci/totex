# Themes

A theme is a JSON file declaring one of three independent layers. The settings pick
one of each (`appearance.colors`, `appearance.style`, `appearance.effects` in
`~/.totex/totex.json`); the light/dark `theme` setting still chooses which half of the
colours is drawn.

| kind | what it decides | missing fields |
|---|---|---|
| `colors` | every colour, per `light` and `dark` half, plus the terminal's 16 | refused whole |
| `style` | corner radius and type | taken from `default` |
| `effects` | window material and opacity, backdrop blur, liquid glass, wave, scanlines | taken from `none` |

Built-ins live in `src/theme/builtin/<id>.<kind>.json` and are read by the same code
as user files (`src/theme/declaration.ts`). Put your own in `~/.totex/themes/*.json`
(any file name). They are reloaded whenever the window regains focus; a file with a
built-in's `id` and `kind` replaces it. A file that does not parse is listed with its
error under Settings → Appearance and is otherwise ignored.

## colors

```json
{
  "kind": "colors",
  "id": "my-colours",
  "name": "My colours",
  "light": {
    "ground": "#eef1f7", "surface": "#ffffff", "edge": "#d5dcea",
    "ink": "#111826", "inkMuted": "#5a6885",
    "accent": "#1f8bff", "accentAlt": "#a92bff",
    "added": "#00a961", "changed": "#ef7000", "removed": "#ff2d55",
    "terminal": {
      "black": "#…", "red": "#…", "green": "#…", "yellow": "#…",
      "blue": "#…", "magenta": "#…", "cyan": "#…", "white": "#…",
      "brightBlack": "#…", "brightRed": "#…", "brightGreen": "#…", "brightYellow": "#…",
      "brightBlue": "#…", "brightMagenta": "#…", "brightCyan": "#…", "brightWhite": "#…"
    }
  },
  "dark": { "…": "the same keys" }
}
```

`ground` fills the workspace, including its header, sidebars, terminal and menus.
Detached card surfaces can use `surface`. Omitting `terminal` uses xterm's defaults. Colours are
`#rgb`, `#rrggbb` or `#rrggbbaa`.

The Neon preset sets the optional top-level `"glow": true`. Its two accents identify
active tabs, terminal numbers and selections against the flat background.

## style

```json
{ "kind": "style", "id": "round", "name": "Round", "radius": 12,
  "font": { "ui": "system-ui, sans-serif", "mono": "\"Cascadia Mono\", monospace", "size": 14 } }
```

`radius` is 0–24 px. `font.size` is the base UI size in px (10–18). The default
UI uses the bundled Archivo variable face with system Japanese fallbacks. Navigation
uses a narrower width of the face and Markdown prose uses its full width. Terminals
and Markdown code use `font.mono`.

## effects

```json
{ "kind": "effects", "id": "glass", "name": "Glass",
  "window": { "material": "acrylic", "opacity": 0.8 },
  "blur": 16,
  "wave": { "enabled": true, "strength": 0.5, "period": 12 },
  "scanlines": 0.3 }
```

- `window.material`: `none`, `mica`, `acrylic` or `blur`, drawn by Windows behind a
  see-through window. `window.opacity` (0–1) is how much of the ground and surfaces is
  painted over it.
- The **Transparent** preset sets `window.contentOpacity` to `0.5`. This applies
  opacity to the finished window, including terminal text, embedded HTML and menus.
  The default value is `1`.
- `blur` softens the shared workspace backdrop and floating controls, in pixels.
  A system preference for reduced transparency makes the window opaque and turns
  off backdrop blur.
- **Liquid Glass** paints the shared workspace background at 60% opacity, so the
  desktop shows through the canvas, explorer and blank terminal cells. The settings
  panel and menus catch highlights from the selected palette. WebView2 also refracts
  the backdrop along their rims. WebKit uses backdrop blur. Set `"liquidGlass": true`
  to use these floating surfaces in a custom effect. Reduced transparency turns off
  the glass treatment.
- `wave` cycles a single window-wide tint between the two accents. `strength` ranges from
  0 to 1 and `period` is the cycle length in seconds. It stands still under reduced motion
  and pauses while the window is hidden or unfocused. Giving a `wave` object turns it on
  unless `enabled` says otherwise.
- `scanlines`: 0–1, CRT lines over terminals.
