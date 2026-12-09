import { useTranslation } from "react-i18next";

import { changeLanguage, type LanguageMode } from "../i18n";
import { useAppSettings } from "../lib/appSettings";
import { Picker } from "./Picker";
import { Row } from "./Row";

const LANGUAGES: readonly LanguageMode[] = ["system", "en", "ja"];

const LANGUAGE_LABELS = {
  system: "language.system",
  en: "language.english",
  ja: "language.japanese",
} as const;

export function LanguageRow() {
  const { t } = useTranslation();
  const { language: current } = useAppSettings();

  return (
    <Row label={t("settings.language")}>
      <Picker
        label={t("settings.language")}
        value={current}
        options={LANGUAGES.map((value) => ({ value, label: t(LANGUAGE_LABELS[value]) }))}
        onChange={changeLanguage}
      />
    </Row>
  );
}
