import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useAppSettings } from "../../../lib/appSettings";
import { previewView } from "../../../lib/filePreview";
import type { FilePreviewNodeData } from "../../../lib/graph";
import type { FilePageActions } from "../../../page/actions";
import { frontValue, readOnSnapshot } from "../../../shell/state";
import { useFollow } from "./follow";
import {
  type History,
  kindOf,
  newHistory,
  remember,
  type Step,
  stepAhead,
  stepBack,
} from "./history";
import { markdownCommand, markdownEdit } from "./markdownEditing";
import { carried, merge } from "./merge";
import type { useReading } from "./reading";
import { countLines, draftOf, writeDraft } from "./text";

type Draft = { text: string; disk: string | null; kept: string | null; dirty: boolean };

/** Where a card handed to another window, or the next front, picks its draft up. */
export function draftKey(requestId: number, path: string): string {
  return `draft.${requestId}.${path}`;
}

/**
 * Only `asked` writes over a conflict or recreates a deleted file. A `quiet` blur or move
 * keeps the draft, while `close` must not discard a draft it cannot save.
 */
export type SaveMode = "auto" | "quiet" | "close" | "asked";

/** How long typing has to pause before what was typed is written. */
const AUTO_SAVE_MS = 600;

/** The caret's place in the paper, counted as `draftOf` counts; `null` when it is not in there. */
function caretIn(paper: HTMLElement): number | null {
  const selection = window.getSelection();
  if (!selection || selection.rangeCount === 0 || !selection.focusNode) return null;
  if (!paper.contains(selection.focusNode)) return null;
  return offsetIn(paper, selection.focusNode, selection.focusOffset);
}

function offsetIn(paper: HTMLElement, node: Node, offset: number): number {
  const range = document.createRange();
  range.setStart(paper, 0);
  range.setEnd(node, offset);
  return draftOf(range.cloneContents()).length;
}

/** Write the entire draft and restore its caret or selection in the new text node. */
function put(paper: HTMLElement, text: string, start: number, end = start): void {
  writeDraft(paper, text);
  const node = paper.firstChild ?? paper;
  window
    .getSelection()
    ?.setBaseAndExtent(node, Math.min(start, text.length), node, Math.min(end, text.length));
}

/** Written whole, with the caret kept where it stood in what it was carried into. */
function rewrite(paper: HTMLElement, text: string): void {
  const before = draftOf(paper);
  const at = caretIn(paper);
  writeDraft(paper, text);
  if (at === null || !paper.firstChild) return;
  const selection = window.getSelection();
  selection?.collapse(paper.firstChild, Math.min(carried(at, before, text), text.length));
}

export function useDraft(
  data: FilePreviewNodeData,
  view: ReturnType<typeof useReading>,
  { saveFilePreview, refreshFilePreview }: FilePageActions,
) {
  const { paper, move, home, showCaret } = view;
  const key = draftKey(data.requestId, data.path);
  const restored = useRef(frontValue<Draft>(key));

  const editable = data.state === "ready" && data.text !== null && !data.truncated;
  const markdown = previewView(data.path) === "markdown";

  const reading = useMemo(
    () => (data.text === null ? null : data.text.replace(/\r\n?/g, "\n")),
    [data.text],
  );
  // An editable box normalises line breaks; the endings the file came with go back on write.
  const crlf = data.text?.includes("\r\n") ?? false;
  // What the paper was last level with on disk, and that same text as the file holds it.
  const kept = useRef<string | null>(null);
  const disk = useRef<string | null>(null);
  const dirty = useRef(false);
  // The draft and the file changed the same place: only a save asked for writes over the file.
  const clashed = useRef(false);

  const [inspectedText, setInspectedText] = useState("");
  const lines = useMemo(() => countLines(inspectedText), [inspectedText]);
  const [unsaved, setUnsaved] = useState(false);
  const [refused, setRefused] = useState(false);
  const writing = useRef<Promise<boolean> | null>(null);
  // The file's text while it is being written, so the card knows its own write when it comes back.
  const written = useRef<string | null>(null);
  const inputTimer = useRef<number | null>(null);
  const saveTimer = useRef<number | null>(null);
  // The paper is a new, empty element each time the text view comes back from another view, so
  // what the last one held is kept for it.
  const filled = useRef<HTMLElement | null>(null);
  const left = useRef<string | null>(null);
  const history = useRef<History>(newHistory());
  // Followed whatever the page draws; the draft is the only thing here that can clash with it.
  const { gone, blocked, look } = useFollow(
    data,
    refreshFilePreview,
    () => Promise.resolve(writing.current),
    dirty,
  );
  // An autosave may have been scheduled before the file was replaced.
  const fileState = useRef({ gone, blocked });
  fileState.current = { gone, blocked };
  const [clash, setClash] = useState(false);
  const { undoDepth } = useAppSettings();
  const depth = useRef(undoDepth);
  depth.current = undoDepth;

  useEffect(() => {
    if (!(window as Window & { __TOTEX_BROWSER_CANVAS__?: boolean }).__TOTEX_BROWSER_CANVAS__)
      return;
    const leaving = (event: BeforeUnloadEvent) => {
      if (
        writing.current ||
        dirty.current ||
        (editable && paper && draftOf(paper) !== kept.current)
      ) {
        event.preventDefault();
        event.returnValue = "";
      }
    };
    window.addEventListener("beforeunload", leaving);
    return () => window.removeEventListener("beforeunload", leaving);
  }, [editable, paper]);

  useLayoutEffect(() => {
    if (!paper) return;
    return () => {
      left.current = draftOf(paper);
    };
  }, [paper]);

  useLayoutEffect(
    () =>
      readOnSnapshot(key, async () => {
        if (writing.current) await writing.current;
        return {
          text: paper ? draftOf(paper) : (left.current ?? restored.current?.text ?? reading ?? ""),
          disk: disk.current,
          kept: kept.current,
          dirty: dirty.current,
        } satisfies Draft;
      }),
    [key, paper, reading],
  );

  const cancelSave = useCallback(() => {
    if (saveTimer.current === null) return;
    clearTimeout(saveTimer.current);
    saveTimer.current = null;
  }, []);

  const cancelInputInspection = useCallback(() => {
    if (inputTimer.current === null) return;
    clearTimeout(inputTimer.current);
    inputTimer.current = null;
  }, []);

  useEffect(
    () => () => {
      cancelInputInspection();
      cancelSave();
    },
    [cancelInputInspection, cancelSave],
  );

  const save = useCallback(
    async (mode: SaveMode = "quiet") => {
      cancelSave();
      if (writing.current && !(await writing.current)) return false;
      if (fileState.current.blocked) return false;
      const create = fileState.current.gone;
      // Nothing typed is lost with a deleted file, so its page can always be closed.
      if (mode === "close" && create) {
        const edited = paper && editable ? draftOf(paper) !== kept.current : dirty.current;
        if (!edited) return true;
      }
      const held = mode !== "asked" && (clashed.current || create);
      if (held) return mode === "quiet";
      // A drawing of a deleted file has no paper; what it was read from is written back.
      if (!paper || !editable) {
        if (!create || data.text === null || data.truncated) return true;
        const went = await saveFilePreview(data.requestId, data.text, undefined, true);
        if (went) look();
        return went;
      }
      cancelInputInspection();
      const draft = draftOf(paper);
      setInspectedText(draft);
      move(0, 0);
      if (draft === kept.current && !create) {
        dirty.current = false;
        setUnsaved(false);
        setRefused(false);
        return true;
      }
      const text = crlf ? draft.split("\n").join("\r\n") : draft;
      written.current = text;
      writing.current = saveFilePreview(data.requestId, text, disk.current ?? undefined, create);
      const went = await writing.current;
      writing.current = null;
      written.current = null;
      if (went) {
        kept.current = draft;
        disk.current = text;
        clashed.current = false;
        setClash(false);
      }
      dirty.current = !went || draftOf(paper) !== draft;
      setUnsaved(dirty.current);
      setRefused(!went);
      // A byte comparison can refuse a write even when size and timestamp still match.
      look(!went);
      return went && !dirty.current;
    },
    [
      cancelInputInspection,
      cancelSave,
      crlf,
      data.requestId,
      data.text,
      data.truncated,
      editable,
      look,
      move,
      paper,
      saveFilePreview,
    ],
  );

  const saveSoon = useCallback(() => {
    cancelSave();
    saveTimer.current = window.setTimeout(() => {
      saveTimer.current = null;
      void save("auto");
    }, AUTO_SAVE_MS);
  }, [cancelSave, save]);

  // Written to the element only when it is not already holding it: React must not own an
  // editable box, and rendering would move the caret.
  useLayoutEffect(() => {
    if (!paper || reading === null) return;
    if (filled.current !== paper) {
      if (filled.current !== null && left.current !== null) writeDraft(paper, left.current);
      filled.current = paper;
    }
    const before = restored.current;
    if (before?.dirty) {
      restored.current = undefined;
      writeDraft(paper, before.text);
      kept.current = before.kept;
      disk.current = before.disk;
      dirty.current = true;
      setInspectedText(before.text);
      setUnsaved(true);
      setRefused(before.disk !== data.text);
      return;
    }
    if (data.text === disk.current) return;
    // Stopped following: the file moving again leaves the paper alone, until the two agree.
    if (clashed.current) {
      kept.current = reading;
      disk.current = data.text;
      if (draftOf(paper) === reading) {
        clashed.current = false;
        dirty.current = false;
        setClash(false);
        setUnsaved(false);
        setRefused(false);
      }
      return;
    }
    // The card's own write, come back as what the file now holds.
    if (data.text === written.current) {
      kept.current = reading;
      disk.current = data.text;
      return;
    }

    // First read, or the file written by something else: the paper follows it, and whatever was
    // typed and not yet written is carried over onto it.
    const first = disk.current === null;
    const draft = draftOf(paper);
    const carriedOver = dirty.current ? merge(kept.current ?? "", draft, reading) : reading;
    kept.current = reading;
    disk.current = data.text;
    if (carriedOver === null) {
      // Both changed the same place: the draft stays, unwritten, until it is saved over the file.
      clashed.current = true;
      setClash(true);
      setRefused(true);
      return;
    }
    if (carriedOver !== draft) {
      if (first) writeDraft(paper, carriedOver);
      else {
        // The file moving under the paper is a step Ctrl+Z can take back like any other.
        remember(
          history.current,
          { text: draft, caret: caretIn(paper) },
          null,
          Date.now(),
          depth.current,
        );
        rewrite(paper, carriedOver);
      }
    }
    dirty.current = carriedOver !== reading;
    clashed.current = false;
    setInspectedText(carriedOver);
    setUnsaved(dirty.current);
    setRefused(false);
    if (first) home();
    else move(0, 0);
    if (dirty.current) saveSoon();
  }, [paper, reading, data.text, home, move, saveSoon]);

  const typing = editable
    ? ({
        contentEditable: "plaintext-only",
        role: "textbox",
        "aria-multiline": true,
        "aria-label": data.name,
      } as const)
    : {};

  // Only the dirty mark is immediate; walking the DOM waits for a pause in typing, and writing
  // the file for a longer one.
  const onInput = useCallback(() => {
    if (!paper) return;
    dirty.current = true;
    setUnsaved(true);
    if (!clashed.current) setRefused(false);
    showCaret();
    cancelInputInspection();
    inputTimer.current = window.setTimeout(() => {
      inputTimer.current = null;
      const draft = draftOf(paper);
      setInspectedText(draft);
      setUnsaved(draft !== kept.current);
      move(0, 0);
    }, 60);
    saveSoon();
  }, [cancelInputInspection, move, paper, saveSoon, showCaret]);

  // Native listeners: React's beforeinput carries no inputType, and these must run before the
  // page's own key handling changes the paper.
  useEffect(() => {
    if (!paper || !editable) return;
    const here = (): Step => ({ text: draftOf(paper), caret: caretIn(paper) });
    const walk = (back: boolean) => {
      const step = (back ? stepBack : stepAhead)(history.current, here());
      if (!step) return;
      put(paper, step.text, step.caret ?? step.text.length);
      onInput();
    };
    const beforeInput = (event: InputEvent) => {
      if (event.inputType === "historyUndo" || event.inputType === "historyRedo") {
        event.preventDefault();
        walk(event.inputType === "historyUndo");
        return;
      }
      remember(history.current, here(), kindOf(event.inputType), Date.now(), depth.current);
    };
    const keyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || event.keyCode === 229) return;
      const command = markdown && markdownCommand(event);
      if (command) {
        const selection = window.getSelection();
        const range = selection?.rangeCount ? selection.getRangeAt(0) : null;
        if (range && paper.contains(range.commonAncestorContainer)) {
          const text = draftOf(paper);
          const start = Math.min(
            text.length,
            offsetIn(paper, range.startContainer, range.startOffset),
          );
          const end = range.collapsed
            ? start
            : Math.min(text.length, start + draftOf(range.cloneContents()).length);
          const edit = markdownEdit(command, text, start, end);
          if (edit) {
            event.preventDefault();
            if (edit.text !== text) {
              remember(
                history.current,
                { text, caret: caretIn(paper) },
                null,
                Date.now(),
                depth.current,
              );
              put(paper, edit.text, edit.start, edit.end);
              onInput();
            }
            return;
          }
        }
      }
      // Tab is written by execCommand, which fires no beforeinput.
      if (event.key === "Tab" && !event.ctrlKey && !event.altKey && !event.metaKey) {
        remember(history.current, here(), null, Date.now(), depth.current);
        return;
      }
      if (!(event.ctrlKey || event.metaKey) || event.altKey) return;
      const key = event.key.toLowerCase();
      if (key !== "z" && key !== "y") return;
      event.preventDefault();
      walk(key === "z" && !event.shiftKey);
    };
    paper.addEventListener("beforeinput", beforeInput);
    paper.addEventListener("keydown", keyDown);
    return () => {
      paper.removeEventListener("beforeinput", beforeInput);
      paper.removeEventListener("keydown", keyDown);
    };
  }, [paper, editable, markdown, onInput]);

  return {
    editable,
    reading,
    lines,
    fileLines: lines - Number(inspectedText.endsWith("\n")),
    unsaved,
    refused: refused || blocked,
    clash: clash || blocked,
    savable: !blocked && data.text !== null && !data.truncated,
    gone,
    save,
    typing,
    onInput,
  };
}
