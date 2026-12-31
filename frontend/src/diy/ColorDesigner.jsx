import { useTranslation } from "react-i18next";
import { useState } from "react";
import { materialLabel, matchesMaterial } from "../materials/labels.js";
import materials from "../../../assets/materials/furniture.json" with { type: "json" };
import MaterialSample from "../components/MaterialSample.jsx";
import { materialTargets } from "./colors.js";

export default function ColorDesigner({ design, partId, disabled, onCommit }) {
  const { t, i18n } = useTranslation();
  const [scope, setScope] = useState("selected"),
    [query, setQuery] = useState(""),
    [family, setFamily] = useState("");
  const part = design?.parts.find((p) => p.id === partId);
  const choices = materials.filter(
    (m) => (!family || m.family === family) && matchesMaterial(m, query),
  );
  const apply = (m) =>
    onCommit((d) => {
      const ids = materialTargets(d, partId, scope);
      d.parts.forEach((p) => {
        if (ids.includes(p.id) && !p.edit_locked) {
          p.material_id = m?.id || null;
          if (m) {
            p.color = m.color;
            p.roughness = m.roughness ?? 0.7;
            p.metallic = m.metallic ?? 0;
          }
        }
      });
      return d;
    });
  return (
    <section
      className="diy-color-designer"
      aria-label={t("diy.materialsAndFinishes")}
    >
      <h3>{t("diy.materialsAndFinishes")}</h3>
      <p>{t("diy.woodFabricLeatherMetalGlassAnd")}</p>
      <fieldset disabled={disabled || !design}>
        <label>
          {t("diy.applyTo")}
          <select
            aria-label={t("diy.applyFinishTo")}
            value={scope}
            onChange={(e) => setScope(e.target.value)}
          >
            <option value="selected">{t("diy.selectedPart")}</option>
            <option value="matching">
              {t("diy.partsWithTheSameMaterial")}
            </option>
            <option value="all">{t("diy.wholeItem")}</option>
          </select>
        </label>
        <label>
          {t("diy.furnitureMaterialCategory")}
          <select
            aria-label={t("diy.furnitureMaterialCategory")}
            value={family}
            onChange={(e) => setFamily(e.target.value)}
          >
            <option value="">{t("diy.all")}</option>
            {[
              ...new Map(
                materials.map((m) => [
                  m.family,
                  materialLabel(m, i18n.language).family,
                ]),
              ),
            ].map(([key, label]) => (
              <option key={key} value={key}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <input
          aria-label={t("diy.searchFurnitureFinishes")}
          placeholder={t("diy.searchWoodFabricOrStone")}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        <div className="diy-finish-grid">
          {choices.map((m) => (
            <button
              key={m.id}
              title={materialLabel(m, i18n.language).name}
              aria-label={t("diy.applyLabel", {
                material: materialLabel(m, i18n.language).name,
              })}
              aria-pressed={part?.material_id === m.id}
              onClick={() => apply(m)}
            >
              <MaterialSample material={m} />
              <span>{materialLabel(m, i18n.language).name}</span>
            </button>
          ))}
        </div>
        <button onClick={() => apply(null)}>
          {t("diy.removeFinishTexture")}
        </button>
      </fieldset>
    </section>
  );
}
