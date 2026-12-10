import { Stack } from "@mui/material";
import { useTranslation } from "react-i18next";
import { usePageWorkspace } from "../page/PageWorkspace";
import { terminalPageId } from "../page/placement";
import { AppearanceRows } from "./AppearanceRows";
import { LanguageRow } from "./LanguageRow";
import { McpRows } from "./McpRows";
import { Group } from "./Row";
import { SettingsSaveStatus } from "./SettingsSaveStatus";
import { ThemeRow } from "./ThemeRow";
import { UndoRow } from "./UndoRow";
import { UpdateRow } from "./UpdateRow";
import { WheelRow } from "./WheelRow";

export function SettingsContent() {
  const { t } = useTranslation();
  const workspace = usePageWorkspace();
  const terminal =
    workspace?.terminals.find((session) => terminalPageId(session.id) === workspace.active) ??
    workspace?.terminals.find((session) => terminalPageId(session.id) === workspace.showing) ??
    workspace?.terminals[0];
  return (
    <Stack
      sx={{
        px: 2,
        py: 1.5,
        gap: 0.5,
      }}
    >
      <SettingsSaveStatus />
      <McpRows cwd={terminal?.cwd} />
      <UndoRow />
      <WheelRow />
      <Group name={t("settings.appearance")}>
        <ThemeRow />
        <AppearanceRows />
      </Group>
      <LanguageRow />
      <UpdateRow />
    </Stack>
  );
}
