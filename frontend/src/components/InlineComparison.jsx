import { useTranslation } from "react-i18next";
import { useState } from "react";
import { Columns2 } from "lucide-react";
import "./inlineComparison.css";

export function ComparisonButton({
  label,
  active,
  onClick,
  disabled = false,
  children,
}) {
  const { t } = useTranslation();
  return (
    <button
      type="button"
      className="comparison-toggle"
      aria-label={label}
      title={label}
      aria-pressed={active}
      disabled={disabled}
      onClick={onClick}
    >
      <Columns2 size={15} aria-hidden="true" />
      {children ?? t("panels.compare")}
    </button>
  );
}

export function ReferencePlan({ src }) {
  const { t } = useTranslation();
  const [failed, setFailed] = useState(false);
  return (
    <figure className="comparison-reference">
      <figcaption>{t("workspace.originalPlan")}</figcaption>
      {failed ? (
        <p role="status">{t("workspace.errorOriginal")}</p>
      ) : (
        <img
          src={src}
          alt={t("workspace.planSource")}
          onError={() => setFailed(true)}
        />
      )}
    </figure>
  );
}
