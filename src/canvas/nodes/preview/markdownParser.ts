import { Marked, type MarkedExtension, type Tokens } from "marked";
import markedFootnote from "marked-footnote";

// Tokenize before Markdown interprets TeX escapes, subscripts or alignment marks.
// The literal delimiters stay visible until the math renderer succeeds.
function formula({ raw }: Tokens.Generic) {
  const escaped = raw.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
  return `<span class="markdown-math">${escaped}</span>`;
}

const math: MarkedExtension = {
  extensions: [
    {
      name: "mathBlock",
      level: "block",
      start(source) {
        // Only look within this paragraph. Scanning the whole remaining file at
        // each paragraph is expensive for long documents with a single equation.
        const next = /\n(?:[ \t]*\n| {0,3}(\$\$|\\\[))/.exec(source);
        return next?.[1] ? next.index : undefined;
      },
      tokenizer(source) {
        const match = /^ {0,3}(?:\$\$[\s\S]+?\$\$|\\\[[\s\S]+?\\\])/.exec(source);
        if (!match) return;
        const end = /^[ \t]*(?:\n|$)/.exec(source.slice(match[0].length));
        if (end) return { type: "mathBlock", raw: match[0] + end[0] };
      },
      renderer: formula,
    },
    {
      name: "mathInline",
      level: "inline",
      start: (source) => source.search(/\$|\\[([]/),
      tokenizer(source) {
        // A space just inside a single dollar or a digit after it usually means currency.
        const match =
          /^(?:\$\$[^\n]+?\$\$|\\\([^\n]+?\\\)|\\\[[^\n]+?\\\]|\$(?![\s$])(?:\\[^\n]|[^\\$\n])+(?<!\s)\$(?!\d))/.exec(
            source,
          );
        if (match) return { type: "mathInline", raw: match[0] };
      },
      renderer: formula,
    },
  ],
};

/** This HTML still includes the author's markup. Sanitize it before display. */
export function parseMarkdown(text: string) {
  // YAML front matter should not become a horizontal rule and a heading.
  const source = text.replace(/^\uFEFF/, "");
  const front = source.match(/^---\r?\n([\s\S]*?)\r?\n(?:---|\.\.\.)[ \t]*(?:\r?\n|$)/);
  const body = front ? source.slice(front[0].length) : source;
  const parser = new Marked({ gfm: true });
  if (/\$|\\[([]/.test(body)) parser.use(math);
  // The footnote extension owns per-document state and needs first pass at block tokens.
  // Avoid a second walk over every token when the document has no footnotes.
  if (body.includes("[^")) parser.use(markedFootnote({ footnoteDivider: true }));
  return { front: front?.[1], html: parser.parse(body, { async: false }) };
}
