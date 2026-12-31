import furniture from "../../../shared/furniture.en.json" with { type: "json" };
import facets from "../../../shared/furniture-facets.json" with { type: "json" };
import tags from "../../../shared/furniture-tags.json" with { type: "json" };

export function facetLabel(code, language) {
  if (Object.hasOwn(facets, code)) return facets[code][language];
  return Object.hasOwn(tags, code) ? tags[code][language] : code;
}

export function furnitureLabel(item, language) {
  if (item.source !== "builtin") return item;
  const category = facetLabel(item.category, language);
  const family = facetLabel(item.family, language);
  const variant = facetLabel(item.variant, language);
  if (language !== "en" || !Object.hasOwn(furniture, item.catalog_kind))
    return { ...item, category, family, variant };
  const entry = furniture[item.catalog_kind];
  const description =
    entry.description ||
    [
      `${variant} · ${category}.`,
      "Dimensions show overall width × depth × height and can be adjusted in the editor.",
      entry.detail,
    ]
      .filter(Boolean)
      .join(" ");
  return {
    name: entry.name,
    variant,
    category,
    family,
    description,
  };
}
