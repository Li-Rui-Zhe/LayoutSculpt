import { languages, nextLanguage } from "./languages.js";
import { Languages } from "lucide-react";
import { useTranslation } from "react-i18next";
import { changeLanguage } from "./index.js";
import "./language.css";

export default function LanguageSwitch() {
  const { i18n } = useTranslation();
  const target = nextLanguage(i18n.language);
  const { switchLabel: label, tag, label: shortName } = languages[target];
  return (
    <button
      type="button"
      className="language-switch"
      lang={tag}
      title={label}
      aria-label={label}
      onClick={() => changeLanguage(target)}
    >
      <Languages size={16} aria-hidden="true" />
      {shortName}
    </button>
  );
}
