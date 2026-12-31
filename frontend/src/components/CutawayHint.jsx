import { useTranslation } from "react-i18next";
import { Info } from "lucide-react";
import "./cutawayHint.css";

export default function CutawayHint({ editing = false, revealed = false }) {
  const { t } = useTranslation();
  return (
    <details className="cutaway-hint">
      <summary aria-label={t("canvas.cutaway")} title={t("canvas.cutaway")}>
        <Info size={14} aria-hidden="true" />
      </summary>
      <p role="note">
        {revealed
          ? t("canvas.selected")
          : t("canvas.hidden")}
        {editing && !revealed && t("canvas.selectHint")}
      </p>
    </details>
  );
}
