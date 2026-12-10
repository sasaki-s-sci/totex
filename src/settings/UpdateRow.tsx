import { Stack, Typography } from "@mui/material";
import { useEffect } from "react";
import { useTranslation } from "react-i18next";
import { version as buildVersion } from "../../package.json";
import { ephemeralIdentity } from "../ephemeral/runtime";
import {
  askChoices,
  declare,
  LATEST,
  layerOf,
  type Reading,
  reading,
  take,
  type UpdateState,
  useUpdate,
} from "../lib/update";
import { PageButton, Row } from "./Row";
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
      {label}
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
  const current = read?.at || ephemeralIdentity().version || buildVersion;
  const busy =
    at.pin === "saving" ||
    Object.values(at.presses).some((press) => press.stage === "taking" || press.stage === "ready");
  let status: string | undefined;
  if (at.check === "failed") status = t("update.checkFailed");
  else if (at.pin === "failed") status = t("update.pinFailed");
  else if (at.check === "done") {
    if (!read?.can) status = t("update.unsupported");
    else if (read.picked === LATEST && (!read.latest || read.latest === current))
      status = t("update.noUpdates");
  }
  return (
    <Stack component="section" aria-label={t("update.version")} sx={{ gap: 0.5 }}>
      <Row label={t("update.version")}>
        <Stack
          direction="row"
          sx={{ alignItems: "center", justifyContent: "flex-end", flexWrap: "wrap", gap: 1 }}
        >
          <Typography variant="body2">{current}</Typography>
          {(read?.can || at.check === "failed") && (
            <PageButton
              disabled={busy || at.check === "checking"}
              onClick={() => void askChoices()}
            >
              {t(at.check === "checking" ? "update.checking" : "update.check")}
            </PageButton>
          )}
        </Stack>
      </Row>
      {read?.can && (
        <VersionRow read={read} disabled={busy} onChange={(version) => void declare(version)}>
          <ApplyVersion cost="patch" at={at} read={read} busy={busy} />
          <ApplyVersion cost="minor" at={at} read={read} busy={busy} />
        </VersionRow>
      )}
      {status && (
        <Typography
          role="status"
          variant="caption"
          sx={{ color: "text.secondary", textAlign: "end" }}
        >
          {status}
        </Typography>
      )}
    </Stack>
  );
}
