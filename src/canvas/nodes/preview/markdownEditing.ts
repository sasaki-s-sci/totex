type Command = "bold" | "italic" | "code" | "link" | "newline" | "indent" | "outdent";
type InlineStyle = "bold" | "italic" | "code";
type Edit = { text: string; start: number; end: number };

export function markdownCommand(event: KeyboardEvent): Command | null {
  if (event.isComposing || event.keyCode === 229 || event.altKey) return null;
  if (event.ctrlKey || event.metaKey) {
    if (event.shiftKey) return null;
    const shortcuts = { b: "bold", i: "italic", e: "code", k: "link" } as const;
    return shortcuts[event.key.toLowerCase() as keyof typeof shortcuts] ?? null;
  }
  if (event.key === "Tab") return event.shiftKey ? "outdent" : "indent";
  return event.key === "Enter" && !event.shiftKey ? "newline" : null;
}

function replace(
  text: string,
  from: number,
  to: number,
  insert: string,
  start: number,
  end = start,
): Edit {
  return {
    text: text.slice(0, from) + insert + text.slice(to),
    start: from + start,
    end: from + end,
  };
}

const QUOTE = /^(?:[ \t]{0,3}>[ \t]?)+/;
const ITEM = /^([-+*]|\d{1,9}[.)])([ \t]+)(?:\[([ xX])\](?:[ \t]+|$))?/;
const FENCE = /^[ \t]{0,3}(`{3,}|~{3,})(.*)$/;

function fenceOn(line: string) {
  return FENCE.exec(line.replace(QUOTE, ""));
}

function closesFence(match: RegExpExecArray, fence: string) {
  return match[1].startsWith(fence) && !match[2].trim();
}

function opensFence(match: RegExpExecArray) {
  return match[1][0] === "~" || !match[2].includes("`");
}

function insideFence(before: string): boolean {
  let open = "";
  for (const line of before.split("\n")) {
    const match = fenceOn(line);
    if (!match) continue;
    if (!open && opensFence(match)) open = match[1];
    else if (open && closesFence(match, open)) open = "";
  }
  return Boolean(open);
}

function newline(text: string, at: number, from: number, to: number): Edit | null {
  const line = text.slice(from, to);
  const quote = QUOTE.exec(line)?.[0] ?? "";
  const indent = /^[ \t]*/.exec(line.slice(quote.length))?.[0] ?? "";
  const prefix = quote + indent;
  const body = line.slice(prefix.length);
  const item = ITEM.exec(body);
  const fence = fenceOn(line);
  if ((!prefix && !item && !fence) || at < from + prefix.length || insideFence(text.slice(0, from)))
    return null;

  if (fence && opensFence(fence) && at === to) {
    const closed = text
      .slice(to + 1)
      .split("\n")
      .some((next) => {
        const match = fenceOn(next);
        return match && closesFence(match, fence[1]);
      });
    const next = `\n${prefix}`;
    return replace(text, at, at, closed ? next : next + next + fence[1], next.length);
  }
  if (item) {
    if (at < from + prefix.length + item[0].length) return null;
    if (!body.slice(item[0].length).trim()) return replace(text, from, to, quote, quote.length);
    const marker = item[1];
    const ordered = /^(\d+)([.)])$/.exec(marker);
    const next = ordered
      ? String(Number(ordered[1]) + 1).padStart(ordered[1].length, "0") + ordered[2]
      : marker;
    const insert = `\n${prefix}${next}${item[2]}${item[3] === undefined ? "" : "[ ] "}`;
    return replace(text, at, at, insert, insert.length);
  }
  if (quote && !body.trim()) {
    const parent = quote.slice(0, quote.lastIndexOf(">"));
    return replace(text, from, to, parent, parent.length);
  }
  if (!prefix) return null;
  return replace(text, at, at, `\n${prefix}`, prefix.length + 1);
}

function indentLines(
  text: string,
  start: number,
  end: number,
  from: number,
  to: number,
  outdent: boolean,
): Edit | null {
  const lines = text.slice(from, to).split("\n");
  if (
    lines.length === 1 &&
    (!ITEM.test(lines[0].replace(QUOTE, "").trimStart()) || insideFence(text.slice(0, from)))
  )
    return null;
  let at = from;
  let anchor = start;
  let head = end;
  const changed = lines.map((line) => {
    const quote = QUOTE.exec(line)?.[0] ?? "";
    const rest = line.slice(quote.length);
    const remove = outdent ? (/^(?:\t| {1,4})/.exec(rest)?.[0].length ?? 0) : 0;
    const insert = outdent ? "" : "    ";
    const offset = at + quote.length;
    const shift = (point: number) =>
      point < offset ? 0 : insert.length - Math.min(remove, point - offset);
    anchor += shift(start);
    head += shift(end);
    at += line.length + 1;
    return quote + insert + rest.slice(remove);
  });
  return replace(text, from, to, changed.join("\n"), anchor - from, head - from);
}

const LEADING_MARK = /^(\*+|_+|`+)/;
const TRAILING_MARK = /(\*+|_+|`+)$/;

function delimiterWidth(style: InlineStyle, left = "", right = ""): number {
  if (!left || left[0] !== right[0]) return 0;
  if (style === "code") return left[0] === "`" && left === right ? left.length : 0;
  if (left[0] === "`") return 0;
  const run = Math.min(left.length, right.length);
  return style === "italic" ? run % 2 : run >= 2 ? 2 : 0;
}

function inlineStyle(style: InlineStyle, text: string, from: number, to: number): Edit {
  const selection = text.slice(from, to);
  // Spaces on the inside of an emphasis delimiter prevent Markdown from recognizing it.
  if (style !== "code" && selection.trim()) {
    from += selection.length - selection.trimStart().length;
    to -= selection.length - selection.trimEnd().length;
  }
  const content = text.slice(from, to);
  const padding =
    style === "code" && (/^`|`$/.test(content) || (/^ [\s\S]* $/.test(content) && content.trim()))
      ? " "
      : "";
  const before = text.slice(0, from);
  const after = text.slice(to);
  const enclosing = (left: string, right: string) =>
    delimiterWidth(style, TRAILING_MARK.exec(left)?.[0], LEADING_MARK.exec(right)?.[0]);
  let outer = enclosing(before, after);
  if (!outer && padding && before.endsWith(" ") && after.startsWith(" ")) {
    const padded = enclosing(before.slice(0, -1), after.slice(1));
    if (padded) outer = padded + 1;
  }
  if (outer) return replace(text, from - outer, to + outer, content, 0, content.length);
  const inner = delimiterWidth(
    style,
    LEADING_MARK.exec(content)?.[0],
    TRAILING_MARK.exec(content)?.[0],
  );
  if (inner && content.length >= 2 * inner) {
    let bare = content.slice(inner, -inner);
    if (style === "code" && bare.startsWith(" ") && bare.endsWith(" ") && bare.trim())
      bare = bare.slice(1, -1);
    return replace(text, from, to, bare, 0, bare.length);
  }
  // A code span can contain runs of backticks shorter than its own delimiter.
  const mark =
    style === "code"
      ? "`".repeat(
          1 + (content.match(/`+/g) ?? []).reduce((max, run) => Math.max(max, run.length), 0),
        )
      : style === "bold"
        ? "**"
        : "*";
  const start = mark.length + padding.length;
  return replace(
    text,
    from,
    to,
    mark + padding + content + padding + mark,
    start,
    start + content.length,
  );
}

export function markdownEdit(
  command: Command,
  text: string,
  start: number,
  end: number,
): Edit | null {
  if (command === "newline" || command === "indent" || command === "outdent") {
    const from = text.slice(0, start).lastIndexOf("\n") + 1;
    // A selection ending at the start of a line does not indent that line.
    const after = text.indexOf("\n", Math.max(start, end - 1));
    const to = after < 0 ? text.length : after;
    if (command === "newline") return start === end ? newline(text, start, from, to) : null;
    return indentLines(text, start, end, from, to, command === "outdent");
  }
  if (command === "link") {
    const selected = text.slice(start, end);
    const caret = selected ? selected.length + 3 : 1;
    return replace(text, start, end, `[${selected}]()`, caret);
  }
  return inlineStyle(command, text, start, end);
}
