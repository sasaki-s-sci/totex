import { useCallback, useEffect, useRef, useState } from "react";
import { type FileStamp, readFileHead, statFile } from "../../../folder/api";
import { folderOf } from "../../../folder/format";
import type { FilePreviewNodeData } from "../../../lib/graph";
import type { FileReading } from "../../../page/actions";
import { watchDirectory } from "../../../sidebar/left/watch";
import { readFilePreview } from "../../hooks/useFilePreviewPlacing";

function same(one: FileStamp | null, other: FileStamp): boolean {
  return one !== null && one.size === other.size && one.modifiedMs === other.modifiedMs;
}

/**
 * Keeps a page level with its file, whatever the page draws: each change in the folder is
 * answered by a stat, and the file is read again only when its size or time moved. `settled`
 * holds the look back while the page's own write is in flight, which would read half a file.
 */
export function useFollow(
  data: FilePreviewNodeData,
  refresh: (id: number, read: FileReading) => void,
  settled: () => Promise<unknown>,
) {
  const [gone, setGone] = useState(false);
  const followed = data.state === "ready" ? data.path : null;
  // Oversized models have no bytes yet. Keep following them as models, even for ASCII formats.
  const whole = data.picture !== null || data.view === "model";
  const known = useRef(data);
  known.current = data;
  const tell = useRef(refresh);
  tell.current = refresh;
  const wait = useRef(settled);
  wait.current = settled;
  const look = useRef<() => void>(() => {});

  useEffect(() => {
    if (!followed) return;
    const folder = folderOf(followed);
    let stopped = false;
    let busy = false;
    let again = false;
    // Revalidate the opening read after mounting. With no reliable timestamp
    // (including older snapshots) we still have to compare the contents.
    const opening = known.current;
    let stamp: FileStamp | null =
      opening.size !== null && opening.modifiedMs != null
        ? { size: opening.size, modifiedMs: opening.modifiedMs }
        : null;
    const step = async () => {
      await wait.current();
      let now: FileStamp;
      try {
        now = await statFile(followed);
      } catch (error) {
        if (!stopped && String(error).includes("no-such-file")) {
          stamp = null;
          setGone(true);
        }
        return;
      }
      if (stopped) return;
      setGone(false);
      if (same(stamp, now)) return;
      const page = known.current;
      const read: FileReading = whole
        ? await readFilePreview(followed, page.view).then((fresh) => ({
            text: fresh.text ?? null,
            size: fresh.size ?? now.size,
            truncated: fresh.truncated ?? false,
            picture: fresh.picture ?? null,
          }))
        : await readFileHead(followed).then((head) => ({
            text: head.text,
            size: head.size,
            truncated: head.truncated,
          }));
      if (stopped) return;
      const htmlChanged = stamp !== null && page.view === "html";
      stamp = now;
      const held = known.current;
      if (
        !htmlChanged &&
        read.text === held.text &&
        read.size === held.size &&
        (read.picture === undefined || read.picture === held.picture)
      )
        return;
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
    look.current = run;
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
  }, [followed, whole]);

  return { gone, look: useCallback(() => look.current(), []) };
}
