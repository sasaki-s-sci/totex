// A native drop is a point and paths, never a browser drop event; `folder/dropInto` says what is
// under it. Native drops copy; internal drags choose copy or move.

import { getCurrentWindow } from "@tauri-apps/api/window";
import { type RefObject, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { copyInto, moveInto } from "../folder/api";
import { folderUnder } from "../folder/dropInto";
import { type CanvasDrop, canvasDropTarget } from "../lib/canvasDrop";
import { type FileDropContext, hasFileDrag, readFileDrag } from "../lib/filePreview";
import { dropFilesOnFrame } from "../lib/frameFileDrop";
import { dropOnTerminal, terminalUnder } from "../lib/terminalDrop";
import { connection } from "../shell/bridge";

const REFUSAL_MS = 2400;

export interface Drops {
  into: string | null;
  refused: string | null;
  preview: CanvasDrop | null;
  uploadFailed: boolean;
  clearUploadFailure: () => void;
  mark: (into: string | null) => void;
  take: (paths: readonly string[], into: string, operation?: "copy" | "move") => void;
}

export function useDrops(
  main: RefObject<HTMLElement | null>,
  openFiles: (
    paths: readonly string[],
    at: { x: number; y: number } | null,
    folder?: string,
    context?: FileDropContext,
  ) => void,
): Drops {
  const [into, setInto] = useState<string | null>(null);
  const [refused, setRefused] = useState<string | null>(null);
  const [preview, setPreview] = useState<CanvasDrop | null>(null);
  const [uploadFailed, setUploadFailed] = useState(false);
  const forget = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(
    () => () => {
      if (forget.current) clearTimeout(forget.current);
    },
    [],
  );

  const mark = useCallback((folder: string | null) => setInto(folder), []);

  const take = useCallback(
    (paths: readonly string[], folder: string, operation: "copy" | "move" = "copy") => {
      if (paths.length === 0) return;
      setInto(folder);
      setRefused(null);
      (operation === "move" ? moveInto : copyInto)([...paths], folder)
        .catch(() => {
          setRefused(folder);
          if (forget.current) clearTimeout(forget.current);
          forget.current = setTimeout(() => setRefused(null), REFUSAL_MS);
        })
        .finally(() => setInto((held) => (held === folder ? null : held)));
    },
    [],
  );

  // biome-ignore lint/correctness/useExhaustiveDependencies: the ref is the window's own and never changes identity
  useEffect(() => {
    const appWindow = getCurrentWindow();
    let cancelled = false;
    let stop: (() => void) | null = null;
    // Scale read once per drag: the window answers in physical pixels, the document in CSS pixels.
    let scale: Promise<number | null> | null = null;
    let latest = 0;
    const targetAt = (target: Element | null, at: { x: number; y: number }) =>
      main.current?.contains(target) ? canvasDropTarget(target, at) : null;
    const frameAt = (target: Element | null) =>
      target instanceof HTMLElement &&
      target.matches(".canvas-frame, .html-reading, .canvas-webpage") &&
      main.current?.contains(target)
        ? target
        : null;
    const upload = (frame: HTMLElement, paths: readonly string[], at: { x: number; y: number }) => {
      setUploadFailed(false);
      void dropFilesOnFrame(frame, paths, at).catch(() => {
        if (!cancelled) setUploadFailed(true);
      });
    };
    const showPreview = (next: CanvasDrop | null) =>
      setPreview((before) =>
        before?.host === next?.host && before?.context.edge === next?.context.edge ? before : next,
      );
    let hoverTimer: ReturnType<typeof setTimeout>;
    const fileHover = (active: boolean) => {
      clearTimeout(hoverTimer);
      document.documentElement.toggleAttribute("data-file-drag", active);
      if (active) hoverTimer = setTimeout(() => fileHover(false), 1000);
    };
    const frameHover = (event: Event) => {
      if (
        connection?.droppedPaths ||
        (event.target instanceof Element && event.target.matches(".canvas-webpage"))
      )
        fileHover((event as CustomEvent).detail === true);
    };
    // Resolve the target at drop time, before asking WebView2 for OS file paths.
    const fileTarget = (at: { x: number; y: number }, dropping: boolean, native: boolean) => {
      const terminal = terminalUnder(at.x, at.y);
      const folder = terminal ? null : folderUnder(at.x, at.y);
      const target = document.elementFromPoint(at.x, at.y);
      const drop = !terminal && !folder ? targetAt(target, at) : null;
      setInto(dropping ? null : folder);
      showPreview(dropping ? null : drop);
      if (terminal) return (paths: string[]) => dropOnTerminal(terminal, paths);
      if (folder) return (paths: string[]) => take(paths, folder);
      if (drop) return (paths: string[]) => openFiles(paths, at, undefined, drop.context);
      const frame = native && frameAt(target);
      return frame ? (paths: string[]) => upload(frame, paths, at) : null;
    };
    const internal = (event: DragEvent) => {
      const at = { x: event.clientX, y: event.clientY };
      const data = event.dataTransfer;
      if (!data) return;
      if (connection?.droppedPaths && event.isTrusted && data.types.includes("Files")) {
        // An iframe handles its own browser drops. On the surrounding app, prevent file navigation.
        const dropping = event.type === "drop";
        fileHover(!dropping);
        const accept = fileTarget(at, dropping, false);
        event.preventDefault();
        event.stopPropagation();
        data.dropEffect = accept ? "copy" : "none";
        if (dropping && accept && data.files.length) {
          const owner = main.current?.querySelector("[data-session-canvas]:not([hidden])");
          void connection
            .droppedPaths(data.files)
            .then((paths) => {
              if (
                !cancelled &&
                paths.length &&
                owner === main.current?.querySelector("[data-session-canvas]:not([hidden])")
              )
                accept(paths);
            })
            .catch(() => {
              if (!cancelled) setUploadFailed(true);
            });
        }
        return;
      }
      if (!hasFileDrag(data)) return;
      const target = event.target instanceof Element ? event.target : null;
      const drop = targetAt(target, at);
      const frame = !drop ? frameAt(target) : null;
      showPreview(event.type === "drop" ? null : drop);
      if (!drop && !frame) return;
      event.preventDefault();
      event.stopPropagation();
      event.dataTransfer.dropEffect = "copy";
      if (event.type === "drop") {
        const paths = readFileDrag(event.dataTransfer)
          .filter((entry) => !entry.isDir)
          .map((entry) => entry.path);
        if (paths.length) {
          if (drop) openFiles(paths, at, undefined, drop.context);
          else if (frame) upload(frame, paths, at);
        }
      }
    };
    const clear = () => {
      setPreview(null);
      setInto(null);
    };
    document.addEventListener("dragover", internal, true);
    document.addEventListener("drop", internal, true);
    document.addEventListener("dragleave", clear, true);
    document.addEventListener("dragend", clear, true);
    document.addEventListener("totex:frame-file-hover", frameHover);

    void appWindow
      .onDragDropEvent(async ({ payload }) => {
        const current = ++latest;
        const owner = main.current?.querySelector("[data-session-canvas]:not([hidden])");
        if (payload.type === "leave") {
          setInto(null);
          setPreview(null);
          return;
        }
        if (payload.type === "enter") {
          setRefused(null);
          scale = appWindow.scaleFactor().catch(() => null);
        }
        // A quick drop can arrive before enter has received the window's scale.
        scale ??= appWindow.scaleFactor().catch(() => null);
        const factor = await scale;
        if (cancelled || factor === null || (payload.type !== "drop" && current !== latest)) return;
        const at = { x: payload.position.x / factor, y: payload.position.y / factor };
        const accept = fileTarget(at, payload.type === "drop", true);
        if (
          payload.type === "drop" &&
          payload.paths.length &&
          owner === main.current?.querySelector("[data-session-canvas]:not([hidden])")
        )
          accept?.(payload.paths);
      })
      .then((unlisten) => {
        if (cancelled) unlisten();
        else stop = unlisten;
      })
      .catch(() => undefined);

    return () => {
      cancelled = true;
      stop?.();
      document.removeEventListener("dragover", internal, true);
      document.removeEventListener("drop", internal, true);
      document.removeEventListener("dragleave", clear, true);
      document.removeEventListener("dragend", clear, true);
      document.removeEventListener("totex:frame-file-hover", frameHover);
      fileHover(false);
    };
  }, [openFiles, take]);

  return useMemo(
    () => ({
      into,
      refused,
      mark,
      take,
      preview,
      uploadFailed,
      clearUploadFailure: () => setUploadFailed(false),
    }),
    [into, refused, mark, take, preview, uploadFailed],
  );
}
