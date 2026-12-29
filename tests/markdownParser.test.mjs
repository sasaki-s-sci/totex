import assert from "node:assert/strict";
import { test } from "node:test";
import { parseMarkdown } from "../src/canvas/nodes/preview/markdownParser.ts";

test("math protects TeX, including Markdown punctuation, before inline formatting", () => {
  const { html } = parseMarkdown(String.raw`日本語$x_1 * x_2 < y$です。\(a \le b\) and $a\$b$.

\[
\begin{aligned}
a &= b \\
c &= d
\end{aligned}
\]

$$x^2$$`);
  assert.equal(html.match(/class="markdown-math"/g)?.length, 5);
  assert.match(html, /x_1 \* x_2 &lt; y/);
  assert.ok(html.includes(String.raw`a &amp;= b \\`));
  assert.ok(html.includes(String.raw`$a\$b$`));
  assert.doesNotMatch(html, /<em>/);
});

test("display formulas on one line do not swallow the intervening text", () => {
  const { html } = parseMarkdown("$$a$$ and $$b$$\n\n\\[c\\] then \\[d\\]");
  assert.equal(html.match(/class="markdown-math"/g)?.length, 4);
  assert.match(html, /<\/span> and <span/);
});

test("prices, escaped dollar signs, code samples and incomplete equations are literal", () => {
  const { html } = parseMarkdown(
    [
      "$10 and $20, \\$a\\$.",
      "",
      "`$x$`",
      "",
      "~~~js",
      "let x = '$x$';",
      "~~~",
      "",
      "$unfinished",
    ].join("\n"),
  );
  assert.doesNotMatch(html, /markdown-math/);
  assert.match(html, /<code>\$x\$<\/code>/);
  assert.match(html, /language-js/);
});

test("a leading equation, front matter and Japanese footnotes coexist across documents", () => {
  const { front, html } = parseMarkdown(
    "\uFEFF---\r\ntitle: A\r\n---\r\n$$y$$\r\n\r\n注[^例]\r\n\r\n[^例]: **内容**",
  );
  assert.equal(front, "title: A");
  assert.match(html, /footnote-%E4%BE%8B/);
  assert.match(html, /<strong>内容<\/strong>/);
  assert.doesNotMatch(parseMarkdown("別の文書[^例]").html, /footnote-/);
});

test("tables, tasks, strikethrough and fenced HTML keep their GFM meaning", () => {
  const { html } = parseMarkdown(
    "| 左 | 右 |\n|:--|--:|\n| ~~旧~~ | $x$ |\n\n- [x] done\n\n~~~html\n<script>alert(1)</script>\n~~~",
  );
  assert.match(html, /<td align="right"><span class="markdown-math">/);
  assert.match(html, /<del>旧<\/del>/);
  assert.match(html, /<input[^>]*checked/);
  assert.match(html, /&lt;script&gt;/);
  assert.doesNotMatch(html, /<script>/);
});
