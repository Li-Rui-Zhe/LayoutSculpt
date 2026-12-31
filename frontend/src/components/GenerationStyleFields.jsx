import { useTranslation } from "react-i18next";
import { Check, ChevronDown, SlidersHorizontal } from "lucide-react";
import { limitText, textLength } from "../text.js";
import { materialLabel } from "../materials/labels.js";
import { materials, materialCategories } from "../catalog.js";
import { useCustomTextures } from "../materials/customTextures.js";
import MaterialSample from "./MaterialSample.jsx";

export function StyleFields({
  style,
  setStyle,
  styleDescription,
  setStyleDescription,
}) {
  const { t } = useTranslation();
  return (
    <div className="field">
      <label>
        {t("create.style")} <small>{t("create.palette")}</small>
      </label>
      <div className="style-options">
        {[
          ["natural", t("create.natural"), t("create.warm")],
          ["cream", t("create.cream"), t("create.soft")],
          ["modern", t("create.modern"), t("create.sleek")],
          ["custom", t("create.custom"), t("create.yourStyle")],
        ].map(([id, title, desc]) => (
          <button
            key={id}
            type="button"
            aria-pressed={style === id}
            className={`style-choice ${id} ${style === id ? "selected" : ""}`}
            onClick={() => setStyle(id)}
          >
            {id !== "custom" && (
              <span className="style-board" aria-hidden="true">
                {["wood", "fabric", "stone"].map((material) => (
                  <img
                    key={material}
                    className={`board-${material}`}
                    src={`/materials/${id}_${material}_color.png`}
                    alt=""
                  />
                ))}
              </span>
            )}
            {id === "custom" && (
              <SlidersHorizontal
                className="style-custom-icon"
                size={22}
                aria-hidden="true"
              />
            )}
            <span className="style-selected" aria-hidden="true">
              {style === id && <Check size={12} />}
            </span>
            <b>{title}</b>
            <small>{desc}</small>
          </button>
        ))}
      </div>
      {style === "custom" && (
        <div className="custom-style-field">
          <label htmlFor="custom-space-style">
            {t("create.describeStyle")}
          </label>
          <textarea
            id="custom-space-style"
            required
            value={styleDescription}
            onChange={(e) =>
              setStyleDescription(limitText(e.target.value, 1000))
            }
            placeholder={t("create.styleExample")}
            aria-describedby="custom-style-help"
          />
          <div className="custom-style-examples">
            {["midcentury", "wabiSabi", "industrial"].map((id) => (
              <button
                key={id}
                type="button"
                onClick={() => setStyleDescription(t("create." + id))}
              >
                {t("create." + id).split(/[，,]/)[0]}
              </button>
            ))}
          </div>
          <p className="field-note" id="custom-style-help">
            {t("create.customHint")}
            {textLength(styleDescription)}/1000
          </p>
          <p className="field-note">{t("create.assetHint")}</p>
        </div>
      )}
    </div>
  );
}

export function FinishFields({ finishes, setFinishes }) {
  const { t, i18n } = useTranslation();
  const textureStatus = useCustomTextures();
  return (
    <details className="creation-materials">
      <summary>
        <span>{t("create.finishes")}</span>
        <small>
          {finishes.walls || finishes.floor
            ? t("create.chosen")
            : t("create.auto")}
        </small>
        <ChevronDown size={16} aria-hidden="true" />
      </summary>
      <div className="field">
        {textureStatus.error && <p role="alert">{t("create.syncFailed")}</p>}
        <p className="field-note">{t("create.finishHint")}</p>
        {[
          ["walls", t("create.walls")],
          ["floor", t("create.floor")],
        ].map(([category, label]) => {
          const options = materialCategories[category]
            .map((id) => materials.find((m) => m.id === id))
            .filter(Boolean);
          const selected = options.find(
            (item) => item.id === finishes[category],
          );
          return (
            <label key={category}>
              {label}
              <select
                aria-label={t("create.material", { label })}
                value={finishes[category]}
                onChange={(e) =>
                  setFinishes((v) => ({
                    ...v,
                    [category]: e.target.value,
                  }))
                }
              >
                <option value="">{t("create.match")}</option>
                {finishes[category] && !selected && (
                  <option value={finishes[category]} disabled>
                    {t("create.savedMaterialUnavailable")}
                  </option>
                )}
                {options.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.recipe ? "DIY · " : ""}
                    {materialLabel(m, i18n.language).name}
                  </option>
                ))}
              </select>
              {selected && (
                <MaterialSample material={selected} className="chip" />
              )}
            </label>
          );
        })}
      </div>
    </details>
  );
}
