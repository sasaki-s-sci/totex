import katex from "katex";
import styles from "katex/dist/katex.min.css?inline";

// The document registers the fonts, and each shadow tree uses the same layout rules.
const sheet = new CSSStyleSheet();
sheet.replaceSync(styles);
document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];

export function renderMath(root: ShadowRoot, formulas: HTMLElement[]) {
  root.adoptedStyleSheets = [sheet];
  for (const element of formulas) {
    const raw = element.textContent.trim();
    const fenced = element.matches("pre > code");
    const displayMode = fenced || raw.startsWith("$$") || raw.startsWith("\\[");
    const width = raw.startsWith("$") && !displayMode ? 1 : 2;
    let tex = fenced ? raw : raw.slice(width, -width);
    if (!fenced && tex.startsWith("`") && tex.endsWith("`")) tex = tex.slice(1, -1);
    const target = document.createElement("span");
    try {
      katex.render(tex, target, { displayMode, trust: false, maxSize: 20, maxExpand: 1000 });
      (fenced ? element.parentElement : element)?.replaceWith(target);
    } catch {
      // A partial equation stays readable while the author finishes it.
    }
  }
}
