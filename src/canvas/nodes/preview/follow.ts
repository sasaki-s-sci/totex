import { type RefObject, useCallback, useEffect, useRef, useState } from "react";
import { type FileStamp, statFile } from "../../../folder/api";
import { folderOf } from "../../../folder/format";
import type { FilePreviewNodeData } from "../../../lib/graph";
import type { FileReading } from "../../../page/actions";
import { watchDirectory } from "../../../sidebar/left/watch";
import { readFilePreview } from "../../hooks/useFilePreviewPlacing";

function same(one: FileStamp | null, other: FileStamp): boolean {
  return one?.modifiedMs != null && one.size === other.size && one.modifiedMs === other.modifiedMs;
}

/** A writer may replace a file by deleting it first; one back within this was never gone. */
const REPLACE_MS = 400;

async function answers(path: string, expected: string): Promise<boolean> {
  return statFile(path).then(
    () => false,
    (error) => String(error).includes(expected),
  );
}

/**
 * An unreachable WSL or SSH host also answers `no-such-file`. The file is only taken as deleted
 * when a folder above it still answers, and the file is still missing after that.
 */
async function deleted(path: string): Promise<boolean> {
  await new Promise((resolve) => setTimeout(resolve, REPLACE_MS));
  if (!(await answers(path, "no-such-file"))) return false;
  for (let folder = folderOf(path); folder; folder = folderOf(folder))
    if (await answers(folder, "is-a-directory")) return answers(path, "no-such-file");
  return false;
}

/**
 * A matching size and reliable timestamp usually spare a reread on directory changes.
 * A rejected write invalidates that check. Wait for pending writes before reading.
 */
export function useFollow(
  data: FilePreviewNodeData,
  refresh: (id: number, read: FileReading) => void,
  settled: () => Promise<unknown>,
  dirty: RefObject<boolean>,
) {
  const [gone, setGone] = useState(false);
  const [blocked, setBlocked] = useState(false);
  const followed = data.state === "ready" ? data.path : null;
  const view = data.view;
  const known = useRef(data);
  known.current = data;
  const tell = useRef(refresh);
  tell.current = refresh;
  const wait = useRef(settled);
  wait.current = settled;
  const look = useRef<(force: boolean) => void>(() => {});

  useEffect(() => {
    if (!followed) return;
    const folder = folderOf(followed);
    let stopped = false;
    let busy = false;
    let again = false;
    let invalidated = false;
    // Revalidate the opening read after mounting. With no reliable timestamp
    // (including older snapshots) we still have to compare the contents.
    const opening = known.current;
    let stamp: FileStamp | null =
      opening.size !== null && opening.modifiedMs != null
        ? { size: opening.size, modifiedMs: opening.modifiedMs }
        : null;
    const step = async () => {
      if (invalidated) {
        stamp = null;
        invalidated = false;
      }
      await wait.current();
      if (stopped) return;
      let now: FileStamp;
      try {
        now = await statFile(followed);
      } catch (error) {
        if (!stopped && String(error).includes("no-such-file")) {
          stamp = null;
          const lost = await deleted(followed);
          if (!stopped && lost) setGone(true);
        }
        return;
      }
      if (stopped) return;
      setGone(false);
      if (same(stamp, now)) return;
      // The previous file may have been too large to supply any picture bytes.
      const { text, size, truncated, picture } = await readFilePreview(followed, view, false);
      if (stopped) return;
      const htmlChanged = stamp !== null && view === "html";
      stamp = now;
      // Applying a binary or partial reading would unmount or disable the editor
      // and let a subsequent close discard its unsaved text.
      const incompatible = dirty.current && (text === null || truncated);
      setBlocked(incompatible);
      if (incompatible) return;
      const held = known.current;
      if (
        !htmlChanged &&
        text === held.text &&
        size === held.size &&
        truncated === held.truncated &&
        picture === held.picture
      )
        return;
      const read: FileReading = { text, size, truncated, picture };
      if (held.view === "html") read.htmlRevision = (held.htmlRevision ?? 0) + 1;
      tell.current(held.requestId, read);
    };
    const run = () => {
      if (busy) {
        again = true;
        return;
      }
      busy = true;
      void step()
        .catch(() => undefined)
        .finally(() => {
          busy = false;
          if (again && !stopped) {
            again = false;
            run();
          }
        });
    };
    look.current = (force) => {
      if (force) invalidated = true;
      run();
    };
    run();
    const stop = folder ? watchDirectory(folder, run) : () => {};
    // A change the watcher missed (a network share, a folder replaced whole) shows on return.
    window.addEventListener("focus", run);
    return () => {
      stopped = true;
      look.current = () => {};
      stop();
      window.removeEventListener("focus", run);
    };
  }, [followed, view, dirty]);

  return {
    gone,
    blocked: blocked && !gone,
    look: useCallback((force = false) => look.current(force), []),
  };
}
