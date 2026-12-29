import hljs from "highlight.js/lib/common";
import type { TFunction } from "i18next";
import { copyText } from "../../../lib/clipboard";
import type { Half } from "../../../theme";

async function highlight(code: HTMLElement, text: string, language: string) {
  // Keep the common grammars on the fast path, and fetch others only on demand.
  const highlighter = hljs.getLanguage(language) ? hljs : (await import("highlight.js")).default;
  if (!highlighter.getLanguage(language)) return;
  // Only the highlighter's escaped output is inserted as markup.
  code.innerHTML = highlighter.highlight(text, { language }).value;
  code.classList.add("hljs");
}

function codeBlock(code: HTMLElement, language: string, t: TFunction) {
  const pre = code.parentElement;
  if (!pre) return;
  const text = code.textContent;
  if (language) void highlight(code, text, language).catch(() => undefined);

  const block = document.createElement("div");
  block.className = "markdown-code";
  const copy = document.createElement("button");
  copy.type = "button";
  const label = t("filePreview.copyCode");
  copy.textContent = label;
  copy.addEventListener("click", async () => {
    copy.disabled = true;
    try {
      await copyText(text.replace(/\n$/, ""));
      copy.textContent = t("filePreview.codeCopied");
    } catch {
      copy.textContent = t("terminal.copyFailed");
    }
    setTimeout(() => {
      copy.textContent = label;
      copy.disabled = false;
    }, 1500);
  });
  pre.replaceWith(block);
  block.append(pre, copy);
}

export function formatCode(page: HTMLElement, root: ShadowRoot, t: TFunction) {
  const formulas = Array.from(page.querySelectorAll<HTMLElement>("span.markdown-math")).filter(
    (element) => !element.closest("pre, code, kbd, samp"),
  );
  for (const code of page.querySelectorAll<HTMLElement>("pre > code:only-child")) {
    const language = code.className.match(/\blanguage-(\S+)/)?.[1].toLowerCase() ?? "";
    if (language === "mermaid") code.parentElement?.classList.add("mermaid");
    else if (["math", "tex", "latex"].includes(language)) formulas.push(code);
    else codeBlock(code, language, t);
  }
  if (formulas.length) {
    void import("./markdownMath")
      .then(({ renderMath }) => {
        if (page.isConnected) renderMath(root, formulas);
      })
      .catch(() => {
        // The original TeX remains in place if the renderer cannot be loaded.
      });
  }
}

/** Each diagram is an image, so its CSS, links and IDs cannot modify the reading. */
export function drawDiagrams(page: HTMLElement, half: Half) {
  const diagrams = page.querySelectorAll<HTMLElement>("pre.mermaid, div.mermaid");
  if (!diagrams.length) return;
  let live = true;
  void import("mermaid")
    .then(async ({ render }) => {
      for (const diagram of diagrams) {
        if (!live) return;
        const text =
          diagram.querySelector<HTMLImageElement>(":scope > img.markdown-diagram")?.alt ??
          diagram.textContent.trim();
        try {
          const { svg } = await render("diagram", text, {
            config: { securityLevel: "stricter", theme: half === "dark" ? "dark" : "neutral" },
          });
          if (!live) return;
          const image = new Image();
          image.alt = text;
          image.className = "markdown-diagram";
          image.src = `data:image/svg+xml,${encodeURIComponent(svg)}`;
          await image.decode();
          if (live) diagram.replaceChildren(image);
        } catch {
          // A malformed diagram is still useful as source. Keep drawing the others.
        }
      }
    })
    .catch(() => {
      // The source is the fallback for a missing diagram chunk, too.
    });
  return () => {
    live = false;
  };
}
