import { useTranslation } from "react-i18next";
import { materialLabel } from "../materials/labels.js";
import { materials, materialCategories } from "../catalog.js";
import MaterialSample from "../components/MaterialSample.jsx";
import { useState } from "react";
import { Check, ChevronDown, ChevronUp } from "lucide-react";

export default function SurfaceFinishPicker({
  category,
  value,
  onChange,
  disabled = false,
  hint = null,
  onBrowse = null,
}) {
  const { t, i18n } = useTranslation();
  const label = category === "walls" ? t("diy.wall") : t("diy.floor");
  const [expanded, setExpanded] = useState(false);
  const ids = materialCategories[category];
  const initial = ids.slice(0, 4);
  if (ids.includes(value) && !initial.includes(value)) initial[3] = value;
  const shown = expanded ? ids : initial;
  const Chevron = expanded ? ChevronUp : ChevronDown;
  return (
    <fieldset className="surface-finish-picker" disabled={disabled}>
      <legend>{t("structure.surfaceMaterial", { surface: label })}</legend>
      {onBrowse && (
        <button
          type="button"
          className="surface-library-link"
          onClick={onBrowse}
        >
          {t("structure.library")}
        </button>
      )}
      {hint && <p>{hint}</p>}
      <div className="surface-finish-grid">
        {shown.map((id) => {
          const m = materials.find((m) => m.id === id);
          const display = materialLabel(m, i18n.language);
          return (
            <button
              key={id}
              type="button"
              aria-label={t("structure.applyToSelected", {
                surface: label,
                material: display.name,
              })}
              aria-pressed={value === id}
              title={`${display.name} · ${display.family} · ${display.finish}`}
              onClick={() => onChange(id)}
            >
              <MaterialSample material={m} />
              {value === id && (
                <span className="surface-selected-mark">
                  <Check size={10} />
                </span>
              )}
              <strong>{display.name}</strong>
            </button>
          );
        })}
      </div>
      <div className="surface-picker-actions">
        {ids.length > 4 && (
          <button
            type="button"
            className="text-button surface-expand"
            aria-expanded={expanded}
            onClick={() => setExpanded(!expanded)}
          >
            {expanded
              ? t("structure.hideMaterials")
              : t("structure.all", { total: ids.length })}{" "}
            <Chevron size={12} />
          </button>
        )}
        <button
          type="button"
          className="text-button"
          aria-label={t("structure.restoreBaseFinishOfSelected", {
            surface: label,
          })}
          disabled={!value}
          onClick={() => onChange(null)}
        >
          {t("structure.restoreDefault")}
        </button>
      </div>
    </fieldset>
  );
}
