import { openUrl } from "@tauri-apps/plugin-opener";
import DOMPurify from "dompurify";
import { useEffect, useLayoutEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import { openPage } from "../../../lib/openPage";
import { useHalf } from "../../../theme";
import styles from "../../styles/markdown.css?inline";
import { drawDiagrams, formatCode } from "./markdownCode";
import { parseMarkdown } from "./markdownParser";
import { loadMarkdownResources } from "./markdownResources";
import { linkTarget, slugOf } from "./markdownTargets";

const ALERTS = ["note", "tip", "important", "warning", "caution"];

export function MarkdownReading({
  text,
  path,
  active = true,
  onOpenFile,
}: {
  text: string;
  /** Relative links and resources are resolved on the document's host. */
  path: string;
  active?: boolean;
  onOpenFile?: (path: string) => void;
}) {
  const mount = useRef<HTMLDivElement>(null);
  const resources = useRef(new Map<string, Promise<string | null>>());
  const open = useRef(onOpenFile);
  open.current = onOpenFile;
  const { t } = useTranslation();
  const half = useHalf();

  useLayoutEffect(() => {
    const host = mount.current;
    if (!host) return;
    // Keep document styles, SVG references and heading IDs local to this pane.
    const root = host.shadowRoot ?? host.attachShadow({ mode: "open" });
    const style = document.createElement("style");
    style.textContent = styles;
    // A detached document cannot request author-supplied relative URLs before
    // resources have been resolved on the right host and frames sandboxed.
    const page = document.implementation.createHTMLDocument().createElement("div");
    page.className = "markdown";
    try {
      draw(page, text);
    } catch {
      // A parser failure must leave the document readable and the canvas usable.
      const fallback = document.createElement("pre");
      fallback.textContent = text;
      page.replaceChildren(fallback);
    }
    const release = loadMarkdownResources(page, path, resources.current);
    const navigate = navigation(page, path, (file) => open.current?.(file));
    page.addEventListener("click", (event) => {
      // Finishing a text selection on a link should not follow it.
      if (event.button === 0 && (window.getSelection()?.isCollapsed ?? true)) navigate(event);
    });
    page.addEventListener("keydown", (event) => {
      if (event.key === "Enter") navigate(event);
    });
    formatCode(page, root, t);
    root.replaceChildren(style, page);
    return () => {
      release();
      page.remove();
    };
  }, [text, path, t]);

  // Redraw diagrams on theme changes without resetting scroll, details or media.
  // biome-ignore lint/correctness/useExhaustiveDependencies: text, path and language replace the page.
  useEffect(() => {
    const page = mount.current?.shadowRoot?.querySelector<HTMLElement>(".markdown");
    if (page) return drawDiagrams(page, half);
  }, [text, path, t, half]);

  useEffect(() => {
    if (active) return;
    for (const player of mount.current?.shadowRoot?.querySelectorAll<HTMLMediaElement>(
      "video, audio",
    ) ?? []) {
      player.pause();
    }
  }, [active]);

  return (
    <div className="markdown-boundary">
      <div ref={mount} />
    </div>
  );
}

function draw(page: HTMLElement, text: string) {
  const { front, html } = parseMarkdown(text);
  page.append(
    DOMPurify.sanitize(html, {
      // Force a leading <style> into the fragment. Styles only mount inside the shadow tree.
      FORCE_BODY: true,
      ADD_TAGS: ["iframe"],
      ADD_ATTR: ["srcdoc"],
      FORBID_TAGS: ["form", "object", "embed", "link", "base", "area", "meta"],
      FORBID_ATTR: [
        "autofocus",
        "autoplay",
        "allow",
        "allowfullscreen",
        "contenteditable",
        "form",
        "formaction",
        "target",
        "download",
        "ping",
        "data-href",
        "popover",
        "popovertarget",
      ],
      RETURN_DOM_FRAGMENT: true,
    }),
  );

  if (front !== undefined) {
    const block = document.createElement("pre");
    block.className = "markdown__front";
    const code = document.createElement("code");
    code.className = "language-yaml";
    code.textContent = front;
    block.append(code);
    page.prepend(block);
  }

  for (const quote of page.querySelectorAll("blockquote")) alert(quote);
  for (const table of page.querySelectorAll("table")) {
    const scroll = document.createElement("div");
    scroll.className = "markdown-table";
    table.replaceWith(scroll);
    scroll.append(table);
  }
}

/** Register anchors and keep all navigation inside Totex. */
function navigation(page: HTMLElement, path: string, open: (path: string) => void) {
  const anchors = new Map<string, Element>();
  for (const element of page.querySelectorAll("[id], a[name]")) {
    const name = element.id || element.getAttribute("name");
    if (name && !anchors.has(name)) anchors.set(name, element);
  }
  const slugs = new Map<string, number>();
  const headings = page.querySelectorAll("h1, h2, h3, h4, h5, h6");
  for (const heading of headings) {
    if (heading.id) continue;
    const slug = slugOf(heading.textContent ?? "");
    let index = slugs.get(slug) ?? 0;
    let name = slug;
    while (anchors.has(name)) name = `${slug}-${++index}`;
    slugs.set(slug, index);
    heading.id = name;
    anchors.set(name, heading);
  }

  for (const marker of page.querySelectorAll("p")) {
    if (marker.childElementCount || !/^\[toc\]$/i.test(marker.textContent.trim())) continue;
    const contents = document.createElement("nav");
    contents.className = "markdown-toc";
    for (const heading of headings) {
      if (!heading.id || heading.closest(".footnotes")) continue;
      const entry = document.createElement("a");
      entry.textContent = heading.textContent;
      entry.setAttribute("href", `#${encodeURIComponent(heading.id)}`);
      entry.style.paddingInlineStart = `${Number(heading.tagName[1]) - 1}em`;
      contents.append(entry);
    }
    if (contents.childElementCount) marker.replaceWith(contents);
  }

  for (const link of page.querySelectorAll("a")) {
    const href = link.getAttribute("href") ?? link.getAttribute("xlink:href") ?? "";
    link.removeAttribute("href");
    link.removeAttribute("xlink:href");
    if (!linkTarget(href, path)) continue;
    link.setAttribute("data-href", href);
    link.setAttribute("role", "link");
    link.setAttribute("tabindex", "0");
    if (!link.getAttribute("title") && !href.startsWith("#")) link.setAttribute("title", href);
  }

  return (event: MouseEvent | KeyboardEvent) => {
    const link = (event.target as Element | null)?.closest?.("a[data-href]");
    const href = link?.getAttribute("data-href");
    if (!href) return;
    event.preventDefault();
    const target = linkTarget(href, path);
    if (!target) return;
    if (target.kind === "anchor") {
      const fragment = href.slice(href.indexOf("#") + 1);
      // Footnote labels may already be percent-encoded in the target id.
      const name = target.name;
      const found = name
        ? (anchors.get(name) ?? anchors.get(fragment) ?? anchors.get(slugOf(name)))
        : page;
      if (!found) return;
      for (let node = found.parentElement; node; node = node.parentElement) {
        if (node instanceof HTMLDetailsElement) node.open = true;
      }
      found.scrollIntoView({ block: "start" });
    } else if (target.kind === "web") {
      if (/^https?:/i.test(target.url)) {
        const mount = (page.getRootNode() as ShadowRoot).host;
        openPage(
          target.url,
          mount.closest<HTMLElement>("[data-session-canvas]")?.dataset.sessionCanvas,
        );
      } else void openUrl(target.url).catch((error) => console.error("Could not open link", error));
    } else {
      open(target.path);
    }
  };
}

/** `> [!NOTE]` and its kin, drawn as GitHub draws them. */
function alert(quote: Element): void {
  const first = quote.firstElementChild;
  if (first?.tagName !== "P") return;
  const lead = first.firstChild;
  if (lead?.nodeType !== Node.TEXT_NODE) return;
  const marker = lead.textContent?.match(/^\s*\[!(\w+)\]\s*/);
  const kind = marker?.[1].toLowerCase();
  if (!marker || !kind || !ALERTS.includes(kind)) return;
  lead.textContent = (lead.textContent ?? "").slice(marker[0].length);
  if (!first.textContent?.trim() && !first.childElementCount) first.remove();
  const title = document.createElement("p");
  title.className = "markdown-alert__title";
  title.textContent = kind[0].toUpperCase() + kind.slice(1);
  quote.prepend(title);
  quote.classList.add("markdown-alert", `markdown-alert--${kind}`);
}
