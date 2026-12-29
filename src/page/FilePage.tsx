import { type CSSProperties, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useReadingSize } from "../canvas/hooks/useReadingSize";
import {
  changed,
  fileRuns,
  patchOf,
  runBox,
  tintRuns,
  useFileDiff,
} from "../canvas/nodes/preview/diff";
import { useDraft } from "../canvas/nodes/preview/draft";
import { LineNumbers, PlainTextReading } from "../canvas/nodes/preview/LineNumbers";
import { PictureReading } from "../canvas/nodes/preview/PictureReading";
import { useReading } from "../canvas/nodes/preview/reading";
import { insertTab, removeTab } from "../canvas/nodes/preview/text";
import { rowOf, useWrappedRows } from "../canvas/nodes/preview/wrap";
import { displayPath } from "../folder/format";
import { useAppSettings } from "../lib/appSettings";
import { drawn, vector } from "../lib/filePreview";
import type { FilePreviewNodeData } from "../lib/graph";
import type { MediaPlayback } from "../lib/media";
import {
  dxfPart,
  epubPart,
  htmlPart,
  markdownPart,
  mediaPart,
  modelPart,
  pdfPart,
  settingsPart,
  tablePart,
} from "../parts";
import type { FilePageActions } from "./actions";
import { FileStanding } from "./FileStanding";
import { FileTools } from "./FileTools";
import { Page } from "./Page";
import { PageNumber } from "./PageNumber";
import { usePageWorkspace } from "./PageWorkspace";
import { filePageId, type PagePlacement } from "./placement";

// `MAX_FILE_HEAD` in src-tauri/src/fs_browse.
const HEAD_KB = 64;

export function FilePage({
  data,
  actions,
  placement = "canvas",
  zoom = 1,
  bare = false,
  registerSave,
  playback,
  onPlaybackChange,
  active,
  rangeAnchor,
  onCloseRange,
}: {
  data: FilePreviewNodeData;
  actions: FilePageActions;
  placement?: PagePlacement;
  /** The canvas's settled zoom, for a page drawn to pixels that must be redrawn sharper. */
  zoom?: number;
  bare?: boolean;
  registerSave?: (save: () => Promise<boolean>) => () => void;
  playback?: MediaPlayback;
  onPlaybackChange?: (playback: MediaPlayback) => void;
  active?: boolean;
  rangeAnchor?: { left: number; top: number } | null;
  onCloseRange?: () => void;
}) {
  const workspace = usePageWorkspace();
  const pageId = filePageId(data.requestId);
  const { t } = useTranslation();
  const { fileTitle, pageText } = useAppSettings();
  const Settings = settingsPart.use(data.view === "settings");
  const { previewFilePreview } = actions;
  const view = useReading();
  const {
    setBody,
    sheet,
    paper,
    setPaper,
    across,
    down,
    move,
    home,
    onWheel,
    showCaret,
    railDown,
    railMove,
    railUp,
  } = view;
  const {
    editable,
    reading,
    lines,
    fileLines,
    unsaved,
    refused,
    clash,
    gone,
    savable,
    save,
    typing,
    onInput,
  } = useDraft(data, view, actions);
  // A deleted file takes its page with it; only text typed and not saved keeps the page open.
  const leaving = gone && !unsaved && data.view !== "settings";
  const standing = clash || (gone && !leaving);
  const leave = useRef(async () => {});
  leave.current = async () => {
    if (await save("close")) actions.closeFilePreview(data.requestId);
  };
  useEffect(() => {
    if (leaving) void leave.current();
  }, [leaving]);
  const registerClose = workspace?.registerClose;
  useEffect(() => registerSave?.(() => save("close")), [registerSave, save]);
  useEffect(
    () =>
      !bare
        ? registerClose?.(pageId, async () => {
            if (!(await save("close"))) return false;
            actions.closeFilePreview(data.requestId);
            return true;
          })
        : undefined,
    [bare, registerClose, pageId, save, actions.closeFilePreview, data.requestId],
  );
  // A page drawn of a file is not the card asking; the card beside it is.
  const diff = useFileDiff(drawn(data.view) ? null : data.path, data.text);
  const runs = fileRuns(diff, fileLines);
  const patch = data.view === "diff" ? patchOf(diff, reading) : "";
  const tints = useMemo(() => tintRuns(patch), [patch]);
  const Markdown = markdownPart.use(data.view === "markdown");
  const Pdf = pdfPart.use(data.view === "pdf");
  const Dxf = dxfPart.use(data.view === "dxf");
  const isMedia = data.view === "video" || data.view === "audio";
  const Media = mediaPart.use(isMedia);
  const Html = htmlPart.use(data.view === "html");
  const Table = tablePart.use(data.view === "table");
  const Model = modelPart.use(data.view === "model");
  const Epub = epubPart.use(data.view === "epub");
  const nativeScroll =
    isMedia ||
    data.view === "picture" ||
    data.view === "plain" ||
    data.view === "markdown" ||
    data.view === "html" ||
    data.view === "table" ||
    data.view === "model" ||
    data.view === "epub";
  const isDocument = data.view === "pdf" || data.view === "dxf";
  const picture =
    vector(data.path) && reading !== null && !data.truncated
      ? `data:image/svg+xml,${encodeURIComponent(reading)}`
      : data.picture;
  const ready = data.state === "ready" && (data.text !== null || picture !== null);
  // Held by the page alone: it follows the page between hosts, as the scroll does.
  const [wrapped, setWrapped] = useState(true);
  const rows = useWrappedRows(paper, wrapped && data.view === "text", lines);
  const [undrawn, setUndrawn] = useState<string | null>(null);
  // The canvas zoom scales the whole card, so this keeps the text's ratio to the page.
  const size = (useReadingSize() * pageText) / 100;

  // The reading resizes but its box does not, so the observer in useReading never sees this.
  // biome-ignore lint/correctness/useExhaustiveDependencies: size and wrapping change the reading's bounds rather than values used here
  useLayoutEffect(() => {
    move(0, 0);
  }, [size, wrapped, move]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: what these change is the length of what is in the card, which is measured rather than read
  useLayoutEffect(() => {
    home();
  }, [data.view, patch, Markdown, home]);

  let footnote: string | null = null;
  if (data.view === "diff") {
    if (diff.truncated) footnote = t("filePreview.patchCut");
  } else if (data.truncated && data.view !== "html") {
    footnote = t("filePreview.truncated", { kilobytes: HEAD_KB });
  }

  return (
    <Page
      bare={bare}
      pageId={pageId}
      placement={placement}
      kind={data.view === "settings" ? "settings-page" : "file-preview"}
      name={fileTitle === "path" ? displayPath(data.path) : data.name}
      title={displayPath(data.path)}
      toolsAtSide={placement === "canvas" && data.view !== "settings"}
      heading={placement === "sidebar" && data.view !== "settings" ? false : undefined}
      leading={placement === "canvas" && <PageNumber id={pageId} name={data.name} />}
      collapsed={placement === "canvas" && data.collapsed}
      pinned={placement === "canvas" && data.pinnedAt !== null}
      bodyRef={setBody}
      onBodyWheel={data.view === "settings" || isDocument || nativeScroll ? undefined : onWheel}
      footnote={footnote}
      style={{ "--reading-size": `${size}px` } as CSSProperties}
      onPointerDown={(event) => {
        // Only when the focus is not already inside: a header press would otherwise blur the reading, which saves the file.
        const card = event.currentTarget;
        if (!card.contains(document.activeElement)) card.focus({ preventScroll: true });
      }}
      onKeyDown={(event) => {
        if ((event.ctrlKey || event.metaKey) && event.shiftKey && event.key.toLowerCase() === "v") {
          event.preventDefault();
          void save(bare ? "close" : "quiet").then(
            (saved) => saved && previewFilePreview?.(data.requestId),
          );
          return;
        }
        if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "s") {
          event.preventDefault();
          void save("asked");
        }
      }}
      tools={
        <>
          {unsaved && (
            <i
              className={`file-preview__unsaved${refused ? " is-refused" : ""}`}
              role="img"
              aria-label={t(refused ? "filePreview.unwritable" : "filePreview.unsaved", {
                name: data.name,
              })}
            />
          )}
          {standing && (
            <FileStanding
              data={data}
              actions={actions}
              gone={gone}
              savable={savable}
              save={() => void save("asked")}
            />
          )}
          <FileTools
            data={data}
            actions={actions}
            placement={placement}
            onMove={
              workspace
                ? () => workspace.move(pageId, placement === "canvas" ? "sidebar" : "canvas")
                : undefined
            }
            onHide={workspace?.hide}
            changed={changed(diff)}
            save={save}
            wrapped={wrapped}
            onWrap={data.view === "text" ? () => setWrapped((held) => !held) : undefined}
          />
        </>
      }
    >
      {bare && (unsaved || standing) && (
        <div className="canvas-file-status" role="status">
          {unsaved && (
            <span>
              {t(refused ? "filePreview.unwritable" : "filePreview.unsaved", { name: data.name })}
            </span>
          )}
          {standing && (
            <FileStanding
              data={data}
              actions={actions}
              gone={gone}
              savable={savable}
              save={() => void save("asked")}
            />
          )}
        </div>
      )}
      {data.view === "settings" &&
        (Settings ? (
          <Settings />
        ) : (
          <p className="file-preview__message">{t("filePreview.loading")}</p>
        ))}
      {data.state === "loading" && (
        <p className="file-preview__message">{t("filePreview.loading")}</p>
      )}
      {data.state === "failed" && (
        <p className="file-preview__message is-error">{t("filePreview.failed")}</p>
      )}
      {data.view !== "settings" &&
        data.state === "ready" &&
        data.text === null &&
        picture === null && (
          <p className="file-preview__message">
            {t(
              isDocument || isMedia || data.view === "model" || data.view === "epub"
                ? "filePreview.documentTooLarge"
                : data.view === "picture"
                  ? "filePreview.tooLarge"
                  : "filePreview.notText",
            )}
          </p>
        )}
      {ready && data.view === "text" && (
        <div className={`file-preview__code${wrapped ? " is-wrapped" : ""}`} ref={sheet}>
          <LineNumbers lines={lines} rows={rows}>
            <div className="file-preview__changes">
              {runs.map((run) => {
                const from = rowOf(rows, run.line - 1);
                return (
                  <i
                    key={`${run.mark}:${run.line}`}
                    className={`file-preview__mark is-${run.mark}`}
                    style={runBox(from, rowOf(rows, run.line - 1 + run.lines) - from)}
                  />
                );
              })}
            </div>
          </LineNumbers>
          {/* Never rendered into: useDraft writes it, because React must not own an editable box. */}
          <pre
            className={`file-preview__text${editable ? " is-editable" : ""}`}
            ref={setPaper}
            suppressContentEditableWarning
            spellCheck={false}
            {...typing}
            onInput={onInput}
            onKeyDown={(event) => {
              if (
                !editable ||
                event.defaultPrevented ||
                event.nativeEvent.isComposing ||
                event.nativeEvent.keyCode === 229 ||
                event.key !== "Tab" ||
                event.ctrlKey ||
                event.altKey ||
                event.metaKey
              )
                return;
              event.preventDefault();
              if (event.shiftKey) removeTab(event.currentTarget);
              else insertTab(event.currentTarget);
            }}
            onKeyUp={showCaret}
            onBlur={() => {
              if (!frontInactive()) void save();
            }}
          />
        </div>
      )}

      {ready && data.view === "diff" && (
        <div className="file-preview__patch" ref={sheet}>
          {tints.map((run) => (
            <i
              key={`${run.tint}:${run.from}`}
              className={`file-preview__tint is-${run.tint}`}
              style={runBox(run.from, run.lines)}
            />
          ))}
          <pre className="file-preview__text">{patch}</pre>
        </div>
      )}

      {ready && data.view === "plain" && <PlainTextReading text={reading ?? ""} />}

      {ready && data.view === "picture" && picture !== null && (
        <div className="file-preview__picture">
          {undrawn === picture ? (
            <p className="file-preview__message">{t("filePreview.notPicture")}</p>
          ) : (
            <PictureReading source={picture} name={data.name} onError={() => setUndrawn(picture)} />
          )}
        </div>
      )}

      {ready && data.view === "markdown" && (
        <div className="file-preview__markdown">
          {Markdown ? (
            <Markdown
              text={reading ?? ""}
              path={data.path}
              active={active}
              onOpenFile={(path) => actions.openLinkedFile(data.requestId, path)}
            />
          ) : (
            <p className="file-preview__message">{t("filePreview.loading")}</p>
          )}
        </div>
      )}

      {ready &&
        data.view === "table" &&
        (Table ? (
          <Table text={reading ?? ""} path={data.path} truncated={data.truncated} />
        ) : (
          <p className="file-preview__message">{t("filePreview.loading")}</p>
        ))}
      {ready &&
        data.view === "model" &&
        picture !== null &&
        (Model ? (
          <Model key={picture} source={picture} name={data.name} path={data.path} active={active} />
        ) : (
          <p className="file-preview__message">{t("filePreview.loading")}</p>
        ))}
      {ready &&
        data.view === "epub" &&
        picture !== null &&
        (Epub ? (
          <Epub key={picture} source={picture} name={data.name} />
        ) : (
          <p className="file-preview__message">{t("filePreview.loading")}</p>
        ))}

      {ready &&
        data.view === "html" &&
        (Html ? (
          <Html path={data.path} revision={data.htmlRevision} />
        ) : (
          <p className="file-preview__message">{t("filePreview.loading")}</p>
        ))}
      {ready &&
        (data.view === "video" || data.view === "audio") &&
        picture !== null &&
        (Media ? (
          <Media
            key={picture}
            source={picture}
            name={data.name}
            kind={data.view}
            playback={playback}
            onPlaybackChange={onPlaybackChange}
            active={active}
            rangeAnchor={bare ? (rangeAnchor ?? null) : undefined}
            onCloseRange={onCloseRange}
          />
        ) : (
          <p className="file-preview__message">{t("filePreview.loading")}</p>
        ))}

      {ready &&
        isDocument &&
        picture !== null &&
        (data.view === "pdf" && Pdf ? (
          <Pdf key={picture} source={picture} name={data.name} zoom={zoom} />
        ) : data.view === "dxf" && Dxf ? (
          <Dxf key={picture} source={picture} name={data.name} />
        ) : (
          <p className="file-preview__message">{t("filePreview.loading")}</p>
        ))}

      {ready && !isDocument && !nativeScroll && data.view !== "settings" && (
        <>
          <i
            className="file-preview__reach file-preview__reach--y"
            ref={down}
            onPointerDown={railDown("y")}
            onPointerMove={railMove}
            onPointerUp={railUp}
            onPointerCancel={railUp}
          />
          <i
            className="file-preview__reach file-preview__reach--x"
            ref={across}
            onPointerDown={railDown("x")}
            onPointerMove={railMove}
            onPointerUp={railUp}
            onPointerCancel={railUp}
          />
        </>
      )}
    </Page>
  );
}

import { frontInactive } from "../shell/bridge";
