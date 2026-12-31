import { Languages } from "lucide-react";
import { useTranslation } from "react-i18next";
import { changeLanguage } from "./index.js";
import "./language.css";

export default function LanguageSwitch() {
  const { i18n } = useTranslation();
  const english = i18n.language === "en";
  const label = english ? "切换到简体中文" : "Switch to English";
  return (
    <button
      type="button"
      className="language-switch"
      lang={english ? "zh-CN" : "en"}
      title={label}
      aria-label={label}
      onClick={() => changeLanguage(english ? "zh" : "en")}
    >
      <Languages size={16} aria-hidden="true" />
      {english ? "中文" : "EN"}
    </button>
  );
}
