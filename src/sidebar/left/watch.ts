import { listen, type UnlistenFn } from "@tauri-apps/api/event";

import { FS_CHANGED_EVENT, watchDirectories } from "../../folder/api";

// A module rather than a context: a directory re-reads itself and nothing else moves.
const open = new Map<string, Set<() => void>>();

let changed = false;
let updating = false;
let listener: Promise<UnlistenFn> | null = null;

/** `onChange` is for the directory's own contents only. */
export function watchDirectory(path: string, onChange: () => void): () => void {
  attach();

  let bucket = open.get(path);
  if (!bucket) {
    bucket = new Set();
    open.set(path, bucket);
    sync();
  }
  bucket.add(onChange);

  return () => {
    const holding = open.get(path);
    if (!holding) return;
    holding.delete(onChange);
    if (holding.size > 0) return;
    open.delete(path);
    sync();
  };
}

function attach() {
  if (listener) return;
  listener = listen<string[]>(FS_CHANGED_EVENT, (event) => {
    for (const path of event.payload) {
      for (const onChange of open.get(path) ?? []) onChange();
    }
  });
}

/** Send one set per render and coalesce changes made while native watchers are being installed. */
function sync() {
  changed = true;
  if (updating) return;
  updating = true;
  queueMicrotask(async () => {
    while (changed) {
      changed = false;
      await watchDirectories([...open.keys()]).catch(() => undefined);
    }
    updating = false;
  });
}
