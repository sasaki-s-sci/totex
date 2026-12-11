import CloseIcon from "@mui/icons-material/Close";
import ContentCopyIcon from "@mui/icons-material/ContentCopy";
import ContentPasteIcon from "@mui/icons-material/ContentPaste";
import DeleteOutlinedIcon from "@mui/icons-material/DeleteOutlined";
import DownloadOutlinedIcon from "@mui/icons-material/DownloadOutlined";
import DriveFileRenameOutlineIcon from "@mui/icons-material/DriveFileRenameOutline";
import FileCopyOutlinedIcon from "@mui/icons-material/FileCopyOutlined";
import FolderOutlinedIcon from "@mui/icons-material/FolderOutlined";
import InsertDriveFileOutlinedIcon from "@mui/icons-material/InsertDriveFileOutlined";
import NotesOutlinedIcon from "@mui/icons-material/NotesOutlined";
import PreviewOutlinedIcon from "@mui/icons-material/PreviewOutlined";
import RouteOutlinedIcon from "@mui/icons-material/RouteOutlined";
import RestoreIcon from "@mui/icons-material/Restore";
import {
  Alert,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogContentText,
  DialogTitle,
  Divider,
  ListItemIcon,
  ListItemText,
  Menu,
  MenuItem,
  Snackbar,
} from "@mui/material";
import { type ReactNode, useEffect, useState } from "react";
import { flushSync } from "react-dom";
import { useTranslation } from "react-i18next";
import {
  copyInto,
  deleteFile,
  deleteFolder,
  downloadEntry,
  duplicateFile,
  readFile,
  revertEntry,
  revertiblePaths,
} from "../../folder/api";
import { refreshChanges } from "../../folder/changes";
import { baseName, displayPath } from "../../folder/format";
import { copyText } from "../../lib/clipboard";
import { type FilePreviewView, previewView } from "../../lib/filePreview";
import { type SelectionEntry, topLevelEntries } from "../../lib/fileSelection";
import type { Naming } from "./NameField";

export type FileMenuTarget = {
  /** The row pointed at; single-entry actions require it to be the only selection. */
  path: string;
  entries: readonly SelectionEntry[];
  action?: "delete";
  name: string;
  isDir: boolean;
  /** Inside a folder, or beside a file in the directory listing it; also where a name is typed. */
  into: string;
  root: string;
  /** Two panes can show one folder; the name is typed in one of them. */
  pane: number;
  /** Only the pane header or its blank area can remove the whole pane. */
  paneRoot?: boolean;
  at: { x: number; y: number };
};

type Props = {
  target: FileMenuTarget | null;
  onOpenFile?: (path: string, folder: string, view: FilePreviewView) => void;
  /** Held by the column, so what is copied in one pane is pasted in another. */
  copied: readonly string[];
  onCopy: (paths: readonly string[]) => void;
  onName: (kind: Naming["kind"]) => void;
  removePane?: { kind: "folder" | "repository"; run: () => void };
  onClose: () => void;
};

export function FileContextMenu({
  target,
  onOpenFile,
  copied,
  onCopy,
  onName,
  removePane,
  onClose,
}: Props) {
  const { t } = useTranslation();
  const [confirmation, setConfirmation] = useState<"delete" | "revert" | null>(null);
  const [revertible, setRevertible] = useState<readonly SelectionEntry[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [went, setWent] = useState<string | null>(null);
  const [remaining, setRemaining] = useState<readonly SelectionEntry[] | null>(null);
  const [naming, setNaming] = useState(false);

  useEffect(() => {
    setConfirmation(target?.action ?? null);
    setRevertible([]);
    setRemaining(null);
    setNaming(false);
    setBusy(null);
    setFailure(null);
    setWent(null);
    if (!target || target.action) return;
    let active = true;
    const entries = topLevelEntries(target.entries);
    revertiblePaths(entries.map((entry) => entry.path))
      .then((paths) => {
        if (!active) return;
        const changed = new Set(paths);
        setRevertible(entries.filter((entry) => changed.has(entry.path)));
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [target]);

  if (!target) return null;
  const { path, isDir, root } = target;
  const entries = topLevelEntries(target.entries);
  const paths = entries.map((entry) => entry.path);
  const selectedPaths = target.entries.map((entry) => entry.path);
  const single = target.entries.length === 1;
  const reverting = confirmation === "revert";
  const pending = remaining ?? (reverting ? revertible : entries);
  // The folder a pane stands in is not offered for removal: the pane would be left showing a folder
  // that is not there.
  const removable = entries.length > 0 && entries.every((entry) => entry.path !== root);

  function name(kind: Naming["kind"]) {
    // Finish menu focus restoration before mounting the inline name field.
    flushSync(() => setNaming(true));
    onName(kind);
  }

  async function confirm() {
    if (!confirmation || !pending.length || (!reverting && !removable)) return;
    setBusy(confirmation);
    setFailure(null);
    const refused: SelectionEntry[] = [];
    let error = t("file.failed");
    for (const entry of pending) {
      try {
        if (reverting) await revertEntry(entry.path);
        else await (entry.isDir ? deleteFolder(entry.path) : deleteFile(entry.path));
      } catch (reason) {
        refused.push(entry);
        const blocked = typeof reason === "string" && reason.match(/^untracked-in-the-way: (.+)$/s);
        if (blocked) error = t("file.revertObstructed", { path: displayPath(blocked[1]) });
      }
    }
    if (reverting) refreshChanges();
    if (refused.length === 0) onClose();
    else {
      setRemaining(refused);
      setFailure(error);
    }
    setBusy(null);
  }

  /** The menu shuts on its way out, except `tell`: an answer worth reading keeps it open. */
  const run = async (
    label: string,
    action: () => Promise<unknown>,
    tell?: (answer: unknown) => string,
  ) => {
    setBusy(label);
    setFailure(null);
    setWent(null);
    try {
      const answer = await action();
      if (!tell) return onClose();
      setWent(tell(answer));
      setBusy(null);
    } catch {
      setFailure(t("file.failed"));
      setBusy(null);
    }
  };

  return (
    <>
      <Menu
        open={confirmation === null}
        disableRestoreFocus={naming}
        onClose={busy ? undefined : onClose}
        anchorReference="anchorPosition"
        anchorPosition={{ top: target.at.y, left: target.at.x }}
        transformOrigin={{ vertical: "top", horizontal: "left" }}
        slotProps={{ paper: { sx: { minWidth: 218 } } }}
      >
        {single &&
          !isDir &&
          onOpenFile &&
          previewView(path) === "html" &&
          (["text", "html"] as const).map((view) => (
            <FileItem
              key={view}
              icon={view === "text" ? <NotesOutlinedIcon /> : <PreviewOutlinedIcon />}
              label={t(view === "text" ? "file.openAsText" : "file.openAsPreviewer")}
              disabled={busy !== null}
              onClick={() => {
                onClose();
                onOpenFile(path, root, view);
              }}
            />
          ))}
        <FileItem
          icon={<InsertDriveFileOutlinedIcon />}
          label={t("file.newFile")}
          disabled={busy !== null}
          onClick={() => name("new-file")}
        />
        <FileItem
          icon={<FolderOutlinedIcon />}
          label={t("file.newFolder")}
          disabled={busy !== null}
          onClick={() => name("new-folder")}
        />
        <Divider />
        <FileItem
          icon={<ContentCopyIcon />}
          label={paths.length > 1 ? t("file.copyMany", { count: paths.length }) : t("file.copy")}
          disabled={busy !== null}
          onClick={() => {
            onCopy(paths);
            onClose();
          }}
        />
        {copied.length > 0 && (
          <FileItem
            icon={<ContentPasteIcon />}
            label={
              copied.length > 1 ? t("file.pasteMany", { count: copied.length }) : t("file.paste")
            }
            disabled={busy !== null}
            onClick={() => void run("paste", () => copyInto([...copied], target.into))}
          />
        )}
        {single && !isDir && (
          <FileItem
            icon={<NotesOutlinedIcon />}
            label={t("file.copyContents")}
            disabled={busy !== null}
            onClick={() => void run("copy-contents", () => copyContents(path))}
          />
        )}
        {single && !isDir && (
          <FileItem
            icon={<FileCopyOutlinedIcon />}
            label={t("file.duplicate")}
            disabled={busy !== null}
            onClick={() => void run("duplicate", () => duplicateFile(path))}
          />
        )}
        <Divider />
        <FileItem
          icon={<DownloadOutlinedIcon />}
          label={
            paths.length > 1 ? t("file.downloadMany", { count: paths.length }) : t("file.download")
          }
          disabled={busy !== null}
          onClick={() =>
            void run(
              "download",
              () => downloadEach(paths),
              (where) => (where as string[]).map(displayPath).join("\n"),
            )
          }
        />
        <Divider />
        <FileItem
          icon={<RouteOutlinedIcon />}
          label={t("file.copyPath")}
          disabled={busy !== null}
          onClick={() => void run("copy-path", () => copyText(selectedPaths.join("\n")))}
        />
        <FileItem
          icon={<RouteOutlinedIcon />}
          label={t("file.copyRelativePath")}
          disabled={busy !== null}
          onClick={() =>
            void run("copy-relative-path", () =>
              copyText(selectedPaths.map((one) => relativePath(root, one)).join("\n")),
            )
          }
        />
        <Divider />
        {single && removable && (
          <FileItem
            icon={<DriveFileRenameOutlineIcon />}
            label={t("file.rename")}
            disabled={busy !== null}
            onClick={() => name("rename")}
          />
        )}
        <FileItem
          icon={<RestoreIcon />}
          label={t("file.revert")}
          disabled={busy !== null || revertible.length === 0}
          onClick={() => {
            setFailure(null);
            setConfirmation("revert");
          }}
        />
        {removable && (
          <FileItem
            icon={<DeleteOutlinedIcon />}
            label={
              entries.length > 1
                ? t("file.deleteMany", { count: entries.length })
                : t("file.delete")
            }
            disabled={busy !== null}
            colour="error.main"
            onClick={() => {
              setFailure(null);
              setConfirmation("delete");
            }}
          />
        )}
        {removePane && <Divider />}
        {removePane && (
          <FileItem
            icon={<CloseIcon />}
            label={t(`${removePane.kind}.remove`)}
            disabled={busy !== null}
            onClick={() => {
              onClose();
              removePane.run();
            }}
          />
        )}
      </Menu>

      {/* Outside the menu: a row added inside it would make the menu taller and move it. */}
      <Snackbar
        open={confirmation === null && (failure !== null || went !== null)}
        anchorOrigin={{ vertical: "bottom", horizontal: "left" }}
      >
        <Alert
          severity={failure ? "error" : "success"}
          sx={{ whiteSpace: "pre-line", wordBreak: "break-all" }}
        >
          {failure ?? t("file.downloaded", { path: went ?? "" })}
        </Alert>
      </Snackbar>

      <Dialog open={confirmation !== null} onClose={busy ? undefined : onClose}>
        <DialogTitle>
          {pending.length > 1
            ? t(reverting ? "file.revertManyTitle" : "file.deleteManyTitle", {
                count: pending.length,
              })
            : t(reverting ? "file.revertTitle" : "file.deleteTitle", {
                name: baseName(pending[0]?.path ?? path),
              })}
        </DialogTitle>
        <DialogContent>
          <DialogContentText>
            {reverting
              ? t("file.revertBody")
              : pending.length > 1
                ? t("file.deleteManyBody")
                : pending[0]?.isDir
                  ? t("file.deleteFolderBody")
                  : t("file.deleteBody")}
          </DialogContentText>
          {target.entries.length > 1 && (
            <ul>
              {pending.map((entry) => (
                <li key={entry.path}>{displayPath(entry.path)}</li>
              ))}
            </ul>
          )}
          {failure && <DialogContentText color="error">{failure}</DialogContentText>}
        </DialogContent>
        <DialogActions>
          <Button disabled={busy !== null} onClick={onClose}>
            {t("file.cancel")}
          </Button>
          <Button
            color="error"
            disabled={busy !== null || !pending.length || (!reverting && !removable)}
            onClick={() => void confirm()}
          >
            {t(reverting ? "file.revert" : "file.delete")}
          </Button>
        </DialogActions>
      </Dialog>
    </>
  );
}

function FileItem({
  icon,
  label,
  disabled,
  colour,
  onClick,
}: {
  icon: ReactNode;
  label: string;
  disabled?: boolean;
  colour?: string;
  onClick: () => void;
}) {
  return (
    <MenuItem disabled={disabled} onClick={onClick} sx={colour ? { color: colour } : undefined}>
      <ListItemIcon sx={colour ? { color: colour } : undefined}>{icon}</ListItemIcon>
      <ListItemText>{label}</ListItemText>
    </MenuItem>
  );
}

/** One at a time: two copies racing for a free name in the same folder could pick the same one. */
async function downloadEach(paths: readonly string[]) {
  const where: string[] = [];
  for (const path of paths) where.push(await downloadEntry(path));
  return where;
}

async function copyContents(path: string) {
  const bytes = new Uint8Array(await readFile(path));
  const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  await copyText(text);
}

export function relativePath(root: string, path: string): string {
  const bare = root.replace(/[\\/]+$/, "");
  if (path === bare) return path.split(/[\\/]/).at(-1) ?? path;
  if (path.startsWith(`${bare}/`) || path.startsWith(`${bare}\\`)) {
    return path.slice(bare.length + 1);
  }
  return path;
}
