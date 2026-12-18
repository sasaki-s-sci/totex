import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import { useCallback, useContext, useEffect, useRef, useState } from "react";
import {
  type FoundRepository,
  listRepositories,
  REPOSITORY_FOUND_EVENT,
  type RepositoryFound,
  stopListing,
} from "../../folder/api";
import { SidebarOpen } from "../Sidebar";
import { byName, withFound } from "./repoOrder";
import { cachedRoot, readRoot } from "./usePaneRoot";
import { watchDirectory } from "./watch";

// One token per walk asked: an event is answered to the walk that found it. Drawn at random
// rather than counted, because the backend's listings outlive a front — a walk an earlier front
// left running must not share a token with one this front asks for.
const walking = new Map<number, (found: RepositoryFound) => void>();
let listener: Promise<UnlistenFn> | null = null;

function draw(): number {
  return Math.floor(Math.random() * Number.MAX_SAFE_INTEGER);
}

/** The found-events listener, up before any walk starts: nothing sent before it is replayed. */
function attach(): Promise<unknown> {
  if (!listener) {
    listener = listen<RepositoryFound>(REPOSITORY_FOUND_EVENT, (event) => {
      walking.get(event.payload.token)?.(event.payload);
    });
  }
  return listener.catch(() => undefined);
}

/** The root's own directories, as one string: what a change under the root is measured against. */
function shapeOf(root: string): Promise<string> {
  return readRoot(root).then((listing) =>
    listing.entries
      .filter((entry) => entry.isDir)
      .map((entry) => entry.name)
      .sort()
      .join("\u0000"),
  );
}

/** A walk asked for: the count tells one asking from the next, `shown` whether the bar goes up. */
interface Walk {
  count: number;
  /** The first walk of a root: the bar says the rows are still coming. */
  shown: boolean;
}

function initialRows(root: string): FoundRepository[] {
  const listing = cachedRoot(root);
  return listing?.entries.some((entry) => entry.name === ".git" && entry.isDir)
    ? [{ path: root, name: listing.name }]
    : [];
}

/**
 * The repositories under `root`, a row at a time as the walk finds them and then whole. The walk
 * runs off the UI thread and is stopped when the pane goes; a change to the root's own contents
 * walks it again, keeping the rows drawn until the new list answers.
 *
 * Walks are taken one at a time: a change that lands while a walk is under way asks for one more
 * once it has ended, rather than cutting it short — a root that keeps changing would otherwise
 * never be listed whole, and the bar would never come down. A walk the root's changes asked for
 * runs behind the rows already there without a bar; the bar is for
 * the first walk of a root, where there are no rows yet to look at. A change under the
 * root is worth a walk only when it changed which directories the root holds: a file written
 * beside them is not.
 */
export function useRepositoryList(root: string, onListed?: (paths: string[]) => void) {
  const open = useContext(SidebarOpen);
  const [rows, setRows] = useState(() => initialRows(root));
  const [listing, setListing] = useState(rows.length === 0);
  const [failed, setFailed] = useState(false);
  const [truncated, setTruncated] = useState(false);
  const [walk, setWalk] = useState<Walk>({ count: 0, shown: rows.length === 0 });
  const listed = useRef<string | null>(null);
  // The walk under way, and whether one more was asked for while it ran (and how).
  const busy = useRef(false);
  const again = useRef<boolean | null>(null);
  // The root's directories as of the last look, so a change that left them alone is no walk.
  const shape = useRef<string | null>(null);

  const ask = useCallback((shown: boolean) => {
    if (busy.current) {
      // The louder asking wins: a walk with a bar is not made quiet by a change beside it.
      again.current = (again.current ?? false) || shown;
      return;
    }
    setWalk((last) => ({ count: last.count + 1, shown }));
  }, []);
  const noticed = useCallback(() => {
    shapeOf(root)
      .then((now) => {
        if (shape.current === now) return;
        shape.current = now;
        ask(false);
      })
      .catch(() => ask(false));
  }, [root, ask]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: walk is the request to list again; onListed is read when the list lands
  useEffect(() => {
    if (!open) return;
    const token = draw();
    let stale = false;
    // A known checkout keeps its row and files while the walk confirms it.
    const first = listed.current !== root;
    if (first) {
      listed.current = root;
      shape.current = null;
      const initial = initialRows(root);
      setRows(initial);
      setListing(initial.length === 0);
      setFailed(false);
      setTruncated(false);
    } else if (walk.shown) {
      setListing(true);
      setFailed(false);
    }
    busy.current = true;
    if (shape.current === null) {
      void shapeOf(root)
        .then((now) => {
          if (!stale && shape.current === null) shape.current = now;
        })
        .catch(() => undefined);
    }

    const settle = () => {
      busy.current = false;
      const more = again.current;
      again.current = null;
      if (more !== null) setWalk((last) => ({ count: last.count + 1, shown: more }));
    };

    walking.set(token, (found) => {
      setRows((held) => withFound(held, { path: found.path, name: found.name }));
    });
    attach()
      .then(() => (stale ? Promise.reject("stopped") : listRepositories(root, token)))
      .then((list) => {
        if (stale) return;
        // The whole list stands in for the rows: a repository gone since the last walk goes too.
        setRows([...list.repositories].sort(byName));
        setTruncated(list.truncated);
        setListing(false);
        setFailed(false);
        if (!list.truncated) onListed?.(list.repositories.map((row) => row.path));
      })
      .catch((error: unknown) => {
        if (stale) return;
        // Stopped by nobody here: whatever came is what there is, and the bar has nothing to wait for.
        if (error !== "stopped") setFailed(true);
        setListing(false);
      })
      .finally(() => {
        // An event still on its way for this walk has nothing to say now.
        walking.delete(token);
        if (!stale) settle();
      });

    return () => {
      stale = true;
      busy.current = false;
      again.current = null;
      walking.delete(token);
      void stopListing(token).catch(() => undefined);
    };
  }, [root, walk, open]);

  // The root's own contents only: a repository made or removed straight under it. Deeper changes
  // are the rows' to notice.
  useEffect(() => (open ? watchDirectory(root, noticed) : undefined), [root, noticed, open]);

  return { rows, listing, failed, truncated };
}
