import { type ReactNode, useLayoutEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import { displayPath } from "../folder/format";
import { useAppSettings } from "../lib/appSettings";
import type { FilePreviewNodeData } from "../lib/graph";
import type { Session } from "../lib/session";
import { terminalPart } from "../parts";
import type { FilePageActions } from "./actions";
import { FilePage } from "./FilePage";
import { Page } from "./Page";
import { PageNumber } from "./PageNumber";
import { type PageControls, PageTools } from "./PageTools";
import { type PagePlacement, terminalPageId } from "./placement";

type Props = { placement: PagePlacement } & (
  | { kind: "file"; data: FilePreviewNodeData; actions: FilePageActions; scale: number }
  | {
      kind: "terminal";
      bare?: boolean;
      heading?: ReactNode;
      session: Session;
      shown: boolean;
      scale: number;
      compact: boolean;
      viewer?: boolean;
      resize?: boolean;
      controls: PageControls;
      onEnded: () => void;
    }
);

/** The same terminal and file views stay mounted while their hosts change. */
export function PageView(props: Props) {
  if (props.kind === "file")
    return (
      <FilePage
        data={props.data}
        actions={props.actions}
        placement={props.placement}
        zoom={props.scale}
      />
    );
  return <TerminalPage {...props} />;
}

function TerminalPage({
  bare,
  heading,
  session,
  placement,
  shown,
  scale,
  compact,
  viewer,
  resize,
  controls,
  onEnded,
}: Extract<Props, { kind: "terminal" }>) {
  const { t } = useTranslation();
  const { fileTitle } = useAppSettings();
  const terminalBody = useRef<HTMLDivElement>(null);
  const previousCompact = useRef(compact);
  useLayoutEffect(() => {
    const body = terminalBody.current;
    if (
      previousCompact.current !== compact &&
      body?.closest(".page")?.contains(document.activeElement)
    ) {
      body.querySelector<HTMLElement>(".xterm-helper-textarea")?.focus({ preventScroll: true });
    }
    previousCompact.current = compact;
  }, [compact]);
  const Terminal = terminalPart.use(true);
  const name = fileTitle === "path" ? displayPath(session.cwd) : session.branch;
  return (
    <Page
      bare={bare}
      pageId={terminalPageId(session.id)}
      placement={placement}
      kind="cli-page"
      name={name}
      heading={placement === "sidebar" ? (heading ?? false) : undefined}
      keepMounted
      toolsAtSide={placement === "canvas"}
      leading={placement === "canvas" && <PageNumber id={terminalPageId(session.id)} name={name} />}
      compact={compact}
      tools={<PageTools name={name} placement={placement} controls={controls} />}
    >
      <div ref={terminalBody} className="cli-page__terminal nodrag nopan nowheel">
        {Terminal ? (
          <Terminal
            session={session}
            shown={shown}
            compact={compact}
            viewer={viewer}
            resize={resize}
            scale={scale}
            onEnded={onEnded}
            background={placement === "sidebar" || bare ? "default" : "paper"}
          />
        ) : (
          <p className="file-preview__message">{t("filePreview.loading")}</p>
        )}
      </div>
    </Page>
  );
}
