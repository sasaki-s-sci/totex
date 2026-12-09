import { Stack, Typography } from "@mui/material";
import { useTranslation } from "react-i18next";
import { LATEST, type Reading } from "../lib/update";
import { Picker } from "./Picker";
import { Row } from "./Row";

function Latest({ version }: { version: string | null }) {
  return (
    <Stack component="span" direction="row" sx={{ alignItems: "baseline", gap: 0.5, minWidth: 0 }}>
      {version && <span>{version}</span>}
      <Typography component="span" variant="caption" sx={{ color: "text.secondary" }}>
        {LATEST}
      </Typography>
    </Stack>
  );
}

// A pinned version the release page no longer offers stays shown, greyed, rather than dropped.
function VersionSelect({
  read,
  disabled,
  onChange,
}: {
  read: Reading;
  disabled: boolean;
  onChange: (version: string | null) => void;
}) {
  const { t } = useTranslation();
  const { can, picked, choices, blocked, latest } = read;
  const held =
    picked !== LATEST && ![...choices, ...blocked].some((choice) => choice.version === picked)
      ? picked
      : null;
  return (
    <Picker
      label={t("update.pin")}
      value={picked}
      disabled={disabled || !can || choices.length === 0}
      displayValue={picked === LATEST ? <Latest version={latest} /> : picked || "—"}
      options={[
        { value: LATEST, label: <Latest version={latest} /> },
        ...(held ? [{ value: held, label: held, disabled: true }] : []),
        ...choices.map(({ version }) => ({ value: version, label: version })),
        ...blocked.map(({ version }) => ({
          value: version,
          label: `${version} — ${t("update.unavailable")}`,
          disabled: true,
        })),
      ]}
      onChange={(version) => onChange(version === LATEST ? null : version)}
    />
  );
}

/** Update actions and the version selection share one settings row. */
export function VersionRow({
  read,
  disabled,
  onChange,
  children,
}: {
  read: Reading;
  disabled: boolean;
  onChange: (version: string | null) => void;
  children?: React.ReactNode;
}) {
  const { t } = useTranslation();
  return (
    <Row label={t("update.version")}>
      <Stack direction="row" sx={{ alignItems: "center", gap: 1, flexWrap: "nowrap" }}>
        {children}
        <VersionSelect read={read} disabled={disabled} onChange={onChange} />
      </Stack>
    </Row>
  );
}
