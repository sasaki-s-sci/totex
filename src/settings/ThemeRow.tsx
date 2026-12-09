import ContrastIcon from "@mui/icons-material/Contrast";
import DarkModeOutlinedIcon from "@mui/icons-material/DarkModeOutlined";
import LightModeOutlinedIcon from "@mui/icons-material/LightModeOutlined";
import { useTranslation } from "react-i18next";

import { updateSettings, useAppSettings } from "../lib/appSettings";
import { Picker } from "./Picker";
import { Row } from "./Row";

const THEMES = [
  { value: "system", label: "theme.system", Icon: ContrastIcon },
  { value: "light", label: "theme.light", Icon: LightModeOutlinedIcon },
  { value: "dark", label: "theme.dark", Icon: DarkModeOutlinedIcon },
] as const;

export function ThemeRow() {
  const { t } = useTranslation();
  const { theme: current } = useAppSettings();

  return (
    <Row label={t("settings.theme")}>
      <Picker
        label={t("settings.theme")}
        value={current}
        options={THEMES.map(({ value, label, Icon }) => ({
          value,
          label: t(label),
          icon: <Icon aria-hidden className="settings-picker-icon" />,
        }))}
        onChange={(theme) => updateSettings({ theme })}
      />
    </Row>
  );
}
