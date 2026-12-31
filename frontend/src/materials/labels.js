import { matchesTerms } from "../text.js";
import { i18n } from "../i18n/index.js";
import english from "../../../shared/materials.en.json" with { type: "json" };
import facets from "../../../shared/material-facets.json" with { type: "json" };

export function materialLabel(material, language) {
  if (!material) return material;
  if (language === "en" && material.id?.startsWith("color:")) {
    return { name: "Custom color", sub: "DIY solid color" };
  }
  const builtin = Object.hasOwn(english, material.id);
  if (!builtin && !material.family && !material.finish) return material;
  const label = language === "en" && builtin ? english[material.id] : material;
  const display = { ...label };
  for (const key of ["family", "finish"]) {
    const code = material[key];
    if (code) display[key] = facets[code]?.[language] ?? code;
  }
  if (material.type === "furniture" && builtin) display.sub = display.family;
  if (material.id?.startsWith("texture:")) {
    const t = i18n.getFixedT(language);
    const { recipe } = material;
    display.sub = recipe
      ? t("finishes.textureInfo", {
          origin: t(`finishes.origin_${recipe.origin}`),
          repeat: recipe.repeat,
          rotation: recipe.rotation,
        })
      : t("finishes.importedTexture");
    display.usage = recipe
      ? t(`finishes.usage_${recipe.category}`)
      : t("finishes.wallAndFloor");
  }
  return display;
}

export function matchesMaterial(material, query = "") {
  if (!query.trim()) return true;
  const fields = [
    materialLabel(material, "zh"),
    materialLabel(material, "en"),
  ].flatMap(({ name, sub, family, usage, finish }) => [
    name,
    sub,
    family,
    usage,
    finish,
  ]);
  return matchesTerms(query, fields);
}
