import { i18n, localizedLabels } from "../i18n/index.js";
import catalog from "../../../assets/furniture/catalog.json" with { type: "json" };
import englishAssets from "../../../shared/furniture.en.json" with { type: "json" };
import kinds from "../../../shared/furniture-kinds.json" with { type: "json" };
import {
  whiteFurnitureCatalog,
  furnitureUseLabels,
} from "../../../shared/white-model/templates.js";

export const furnitureKeys = Object.fromEntries(
  Object.keys(kinds).map((kind) => [kind, "furnitureKinds." + kind]),
);
export const furnitureNames = localizedLabels(furnitureKeys);
const builtins = new Map(catalog.items.map((item) => [item.kind, item.name]));

// A user name can match a default label exactly. Only the origin determines
// whether the display name follows the UI language.
export function furnitureName(item, language = i18n.language) {
  if (!item) return "";
  if (!item.auto_name && item.name) return item.name;
  const asset = item.panorama_asset;
  if (
    item.asset_id &&
    asset?.snapshot === item.asset_id &&
    builtins.has(asset.catalog_kind)
  )
    return language === "en"
      ? englishAssets[asset.catalog_kind].name
      : builtins.get(asset.catalog_kind);
  if (furnitureUseLabels.has(item.use_id))
    return furnitureUseLabels.get(item.use_id)[language];
  const template = whiteFurnitureCatalog[item.white_template];
  if (template && template.kind === item.kind)
    return template.label[language];
  return kinds[item.kind]?.[language] || item.name || "";
}
