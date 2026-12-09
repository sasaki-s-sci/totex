import assert from "node:assert/strict";
import { test } from "node:test";
import { markdownCommand, markdownEdit } from "../src/canvas/nodes/preview/markdownEditing.ts";

const enter = (text, at = text.length) => markdownEdit("newline", text, at, at);

test("Markdown continues and exits lists, checkboxes and nested quotations", () => {
  for (const [line, continuation] of [
    ["* item", "* "],
    ["07) item", "08) "],
    [">   - [X] done", ">   - [ ] "],
    ["> > quoted", "> > "],
  ]) {
    const text = `${line}\n${continuation}`;
    assert.deepEqual(enter(line), { text, start: text.length, end: text.length });
  }
  assert.equal(enter("1. ").text, "");
  assert.equal(enter("> - [ ] ").text, "> ");
  assert.equal(enter("> > ").text, "> ");
  assert.equal(enter("- one two", 5).text, "- one\n-  two");
  assert.equal(enter("regular text"), null);
});

test("fence completion preserves the language, indentation and any existing closer", () => {
  const open = "  ````ts";
  const next = `${open}\n  `;
  assert.deepEqual(enter(open), {
    text: `${next}\n  \`\`\`\``,
    start: next.length,
    end: next.length,
  });
  assert.equal(enter("~~~js\ncode\n~~~~", 5).text, "~~~js\n\ncode\n~~~~");
  assert.equal(enter("```\n- literal"), null);
  assert.equal(enter("~~~\n- literal\n~~~"), null);
  assert.equal(enter("~~~\n- literal\n~~~\n- item").text, "~~~\n- literal\n~~~\n- item\n- ");
});

test("list indentation preserves selection and excludes a following unselected line", () => {
  const text = "> - a\n> - b\n> - c";
  const end = text.lastIndexOf(">");
  const indent = markdownEdit("indent", text, 2, end);
  assert.deepEqual(indent, { text: ">     - a\n>     - b\n> - c", start: 6, end: end + 8 });
  assert.deepEqual(markdownEdit("outdent", indent.text, indent.start, indent.end), {
    text,
    start: 2,
    end,
  });
  assert.equal(markdownEdit("indent", "plain", 3, 3), null);
});

test("inline shortcuts wrap and unwrap selections or position the caret for typing", () => {
  for (const [command, mark] of [
    ["bold", "**"],
    ["italic", "*"],
    ["code", "`"],
  ]) {
    const wrapped = markdownEdit(command, "one two", 4, 7);
    assert.deepEqual(wrapped, {
      text: `one ${mark}two${mark}`,
      start: 4 + mark.length,
      end: 7 + mark.length,
    });
    assert.deepEqual(markdownEdit(command, wrapped.text, wrapped.start, wrapped.end), {
      text: "one two",
      start: 4,
      end: 7,
    });
    assert.equal(markdownEdit(command, "", 0, 0).start, mark.length);
  }
  assert.deepEqual(markdownEdit("link", "資料", 0, 2), { text: "[資料]()", start: 5, end: 5 });
  assert.deepEqual(markdownEdit("link", "", 0, 0), { text: "[]()", start: 1, end: 1 });
});

test("inline styles preserve Japanese word boundaries, spaces and literal backticks", () => {
  assert.equal(markdownEdit("italic", "これは重要です", 3, 5).text, "これは*重要*です");
  assert.equal(markdownEdit("bold", "a word here", 1, 7).text, "a **word** here");
  const nested = markdownEdit("italic", "**資料**", 2, 4);
  assert.equal(nested.text, "***資料***");
  assert.equal(markdownEdit("italic", nested.text, nested.start, nested.end).text, "**資料**");
  const code = markdownEdit("code", "x + `y`.", 0, 7);
  assert.equal(code.text, "`` x + `y` ``.");
  assert.equal(markdownEdit("code", code.text, code.start, code.end).text, "x + `y`.");
});

test("Markdown commands respect IME confirmation, modified Enter and unrelated shortcuts", () => {
  assert.equal(markdownCommand({ key: "Enter", isComposing: true }), null);
  assert.equal(markdownCommand({ key: "Enter", keyCode: 229 }), null);
  assert.equal(markdownCommand({ key: "Enter", shiftKey: true }), null);
  assert.equal(markdownCommand({ key: "b", metaKey: true }), "bold");
  assert.equal(markdownCommand({ key: "v", ctrlKey: true, shiftKey: true }), null);
  assert.equal(markdownCommand({ key: "Tab", ctrlKey: true }), null);
});
