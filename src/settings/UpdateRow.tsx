import InfoOutlinedIcon from "@mui/icons-material/InfoOutlined";
import { Box, Stack, Tooltip, Typography } from "@mui/material";
import { useEffect } from "react";
import { useTranslation } from "react-i18next";
import { ephemeralIdentity } from "../ephemeral/runtime";
import {
  askChoices,
  declare,
  layerOf,
  type Reading,
  reading,
  take,
  type UpdateState,
  useUpdate,
} from "../lib/update";
import { PageButton, ROW_HEIGHT } from "./Row";
import { VersionRow } from "./VersionRow";

type Cost = "patch" | "minor";

function ApplyVersion({
  cost,
  at,
  read,
  busy,
}: {
  cost: Cost;
  at: UpdateState;
  read: Reading;
  busy: boolean;
}) {
  const { t } = useTranslation();
  const isPatch = cost === "patch";
  const target = isPatch ? read.patch : read.minor;
  const layer = (target && layerOf(at, target)) ?? (isPatch ? "ephemeral" : "persistent");
  const press = at.presses[layer];
  const stage = target && press.version === target.version ? press.stage : "rest";
  const moves = target && target.version !== (isPatch ? read.at : read.app);
  const kind = t(isPatch ? "update.patch" : "update.minor");
  const params = { kind, version: target?.version };
  let label = moves ? t("update.take", params) : kind;
  const action = !isPatch ? "update.restart" : read.reopens ? "update.reopen" : "update.take";
  let title = moves ? t(action, params) : t(target ? "update.kept" : "update.none", params);
  if (stage === "taking" || stage === "ready") {
    label = t(stage === "taking" ? "update.adjusting" : "update.ready");
    title = label;
  } else if (stage === "failed" || stage === "held") {
    label = t("update.retry", params);
    title = t(stage === "held" ? "update.unavailable" : "update.failed");
  }
  return (
    <PageButton
      danger={stage === "failed" || (!isPatch && Boolean(moves))}
      disabled={busy || !moves}
      title={title}
      onClick={() => {
        if (target) void take(layer, target.version);
      }}
    >
      <Box
        component="span"
        sx={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}
      >
        {label}
      </Box>
    </PageButton>
  );
}

export function UpdateRow() {
  const { t } = useTranslation();
  const at = useUpdate();
  useEffect(() => {
    void askChoices();
  }, []);
  const read = reading(at);
  const busy =
    at.pin === "saving" ||
    Object.values(at.presses).some((press) => press.stage === "taking" || press.stage === "ready");
  let status: string | undefined;
  if (at.check === "failed") status = t("update.checkFailed");
  else if (at.pin === "failed") status = t("update.pinFailed");
  else if (at.check === "done" && !read?.can) status = t("update.unsupported");
  return (
    <Stack
      component="section"
      aria-label={t("update.version")}
      direction="row"
      sx={{ minHeight: ROW_HEIGHT, alignItems: "center", gap: 0.5 }}
    >
      <Typography variant="body2" noWrap sx={{ flexShrink: 0 }}>
        {t("update.version")}
      </Typography>
      {status && (
        <Tooltip title={status}>
          <Box
            component="span"
            role="status"
            tabIndex={0}
            sx={{ display: "inline-flex", color: "text.secondary" }}
          >
            <InfoOutlinedIcon sx={{ fontSize: 16 }} titleAccess={status} />
          </Box>
        </Tooltip>
      )}
      {read?.can ? (
        <VersionRow read={read} disabled={busy} onChange={(version) => void declare(version)}>
          <ApplyVersion cost="patch" at={at} read={read} busy={busy} />
          <ApplyVersion cost="minor" at={at} read={read} busy={busy} />
        </VersionRow>
      ) : (
        <Typography variant="body2" noWrap sx={{ ml: "auto" }}>
          {read?.at || ephemeralIdentity().version}
        </Typography>
      )}
    </Stack>
  );
}
