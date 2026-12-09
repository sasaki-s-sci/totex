import { useTranslation } from "react-i18next";
import { updateSettings, useAppSettings } from "../lib/appSettings";
import { Picker } from "./Picker";
import { Row } from "./Row";
export function FileTitleRow() {
  const { t } = useTranslation();
  const { fileTitle } = useAppSettings();
  return (
    <Row label={t("settings.fileTitle")}>
      <Picker
        label={t("settings.fileTitle")}
        value={fileTitle}
        options={[
          { value: "name", label: t("settings.fileName") },
          { value: "path", label: t("settings.fullPath") },
        ]}
        onChange={(fileTitle) => updateSettings({ fileTitle })}
      />
    </Row>
  );
}
