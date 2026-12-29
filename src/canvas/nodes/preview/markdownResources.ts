import { readFileData } from "../../../folder/api";
import { mediaType, mediaView, pictureType } from "../../../lib/filePreview";
import { readFilePreview } from "../../hooks/useFilePreviewPlacing";
import { webAddress } from "../../model";
import { openHtmlPreview } from "./htmlPreview";
import { linkTarget, pictureTarget } from "./markdownTargets";

async function localResource(path: string, type: string) {
  const view = mediaView(path);
  // The browser's streaming URL carries a canvas token. Never put that URL
  // in a document whose author can supply CSS attribute selectors.
  if (view && !("__TOTEX_BROWSER_CANVAS__" in window)) {
    return (await readFilePreview(path, view)).picture;
  }
  const read = await readFileData(path);
  return read.data === null ? null : `data:${type};base64,${read.data}`;
}

/** Replace resource URLs before attaching any nodes to the application document. */
export function loadMarkdownResources(
  page: HTMLElement,
  path: string,
  files: Map<string, Promise<string | null>>,
) {
  const used = new Set<string>();
  const close: (() => void)[] = [];
  let live = true;

  function resource(element: Element, attr: "src" | "poster", media = false) {
    const ref = element.getAttribute(attr) ?? "";
    element.removeAttribute(attr);
    if (media && /^data:(?:video|audio)\//i.test(ref)) {
      element.setAttribute(attr, ref);
      return;
    }
    const target = pictureTarget(ref, path);
    if (target?.kind === "web") {
      if (!media || /^https?:/i.test(target.url)) element.setAttribute(attr, target.url);
      return;
    }
    if (target?.kind !== "file") return;
    const type = media ? mediaType(target.path) : pictureType(target.path);
    if (!type) return;
    used.add(target.path);
    let source = files.get(target.path);
    if (!source) {
      source = localResource(target.path, type).catch(() => null);
      files.set(target.path, source);
    }
    void source.then((url) => {
      if (!live || !url) return;
      element.setAttribute(attr, url);
      // A <source> populated after insertion does not restart media selection.
      if (element.parentElement instanceof HTMLMediaElement) element.parentElement.load();
    });
  }

  for (const element of page.querySelectorAll("img[srcset], source[srcset]")) {
    // A local picture must use the host reader. Fall back to the <img> in that case.
    const candidates = (element.getAttribute("srcset") ?? "").split(",");
    if (candidates.some((item) => pictureTarget(item.trim().split(/\s+/)[0], path)?.kind !== "web"))
      element.removeAttribute("srcset");
  }
  for (const image of page.querySelectorAll("img")) {
    image.setAttribute("referrerpolicy", "no-referrer");
    resource(image, "src");
  }
  for (const player of page.querySelectorAll("video, audio")) {
    player.setAttribute("controls", "");
    player.setAttribute("preload", "metadata");
    if (player.hasAttribute("poster")) resource(player, "poster");
    resource(player, "src", true);
    for (const source of player.querySelectorAll(":scope > source")) resource(source, "src", true);
  }
  // Reuse pending and completed reads across redraws, dropping obsolete entries.
  for (const file of files.keys()) if (!used.has(file)) files.delete(file);

  for (const frame of page.querySelectorAll("iframe")) {
    const target = linkTarget(frame.getAttribute("src") ?? "", path);
    frame.removeAttribute("src");
    frame.referrerPolicy = "no-referrer";
    frame.loading = "lazy";
    // Inline documents are display-only. A separate page may run its scripts,
    // but never gains the embedding document's origin or top-level navigation.
    if (frame.hasAttribute("srcdoc")) {
      frame.setAttribute("sandbox", "");
      continue;
    }
    frame.setAttribute("sandbox", "allow-scripts allow-presentation");
    if (target?.kind === "file" && /\.html?$/i.test(target.path)) {
      close.push(
        openHtmlPreview(target.path, (url) => {
          if (url) frame.src = url;
          else frame.replaceWith(frame.title || target.path);
        }),
      );
    } else if (target?.kind === "web") {
      try {
        frame.src = webAddress(target.url, location.origin).href;
      } catch {
        frame.remove();
      }
    } else frame.remove();
  }

  return () => {
    live = false;
    for (const release of close) release();
  };
}
