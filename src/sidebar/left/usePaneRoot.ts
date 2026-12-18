import { useContext, useEffect, useState } from "react";
import { type Listing, readDirectory } from "../../folder/api";
import { refreshChanges, useDirectoryChanges } from "../../folder/changes";
import { SidebarOpen } from "../Sidebar";
import { watchDirectory } from "./watch";

// Keep the header and file rows across folder/git switches; always revalidate on mount.
const roots = new Map<string, Listing>();
const requests = new Map<string, Promise<Listing>>();

export function cachedRoot(path: string) {
  return roots.get(path) ?? null;
}

// The header, rows and repository list react to the same notification.
// Share that read only within this turn so a later write always gets a fresh one.
export function readRoot(path: string): Promise<Listing> {
  const requested = requests.get(path);
  if (requested) return requested;
  const result = readDirectory(path, true).then((listing) => {
    const last = cachedRoot(path);
    return last && sameListing(last, listing) ? last : listing;
  });
  requests.set(path, result);
  queueMicrotask(() => requests.delete(path));
  return result;
}

// Remote polls can report the same write on two successive ticks.
function sameListing(a: Listing, b: Listing) {
  return (
    a.path === b.path &&
    a.name === b.name &&
    a.parent === b.parent &&
    a.distro === b.distro &&
    a.truncated === b.truncated &&
    a.entries.length === b.entries.length &&
    a.entries.every((entry, i) => {
      const next = b.entries[i];
      return (
        entry.name === next.name &&
        entry.path === next.path &&
        entry.isDir === next.isDir &&
        entry.isSymlink === next.isSymlink &&
        entry.isHidden === next.isHidden &&
        entry.size === next.size &&
        entry.modifiedMs === next.modifiedMs
      );
    })
  );
}

export function usePaneRoot(path: string) {
  const open = useContext(SidebarOpen);
  const answer = useDirectoryChanges(path, open);
  const [reading, setReading] = useState(() => ({ path, root: cachedRoot(path) }));
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!open) return;
    let stale = false;
    let request = 0;
    setReading({ path, root: cachedRoot(path) });
    setFailed(false);
    const read = () => {
      const current = ++request;
      readRoot(path)
        .then((listing) => {
          if (stale || current !== request) return;
          roots.delete(path);
          roots.set(path, listing);
          const oldest = roots.keys().next().value;
          if (roots.size > 100 && oldest !== undefined) roots.delete(oldest);
          setReading((old) =>
            old.path === path && old.root === listing ? old : { path, root: listing },
          );
          setFailed(false);
        })
        .catch(() => {
          if (stale || current !== request) return;
          roots.delete(path);
          setFailed(true);
        });
    };
    read();
    const stop = watchDirectory(path, () => {
      read();
      refreshChanges(path);
    });
    return () => {
      stale = true;
      stop();
    };
  }, [path, open]);

  return { root: reading.path === path ? reading.root : cachedRoot(path), failed, answer };
}
