import catalog from "../../assets/white-model/furniture.json" with { type: "json" };

export const whiteFurnitureCatalog = catalog;
const byAsset = new Map(
  Object.entries(catalog).flatMap(([key, entry]) =>
    entry.catalog.map((id) => [id, key]),
  ),
);

export const classicShapes = new Set([
  "sofa",
  "chaiseLeft",
  "chaiseRight",
  "bedDouble",
  "bedSingle",
  "table",
  "roundTable",
  "chair",
  "bench",
]);

export const furnitureUseLabels = new Map(
  Object.values(catalog).flatMap((entry) => Object.entries(entry.uses || {})),
);

export function whiteFurnitureKey(item) {
  if (!item || item.edit_hidden || item.diy || item.size_reference) return null;
  const pinned = item.asset_id || item.source_asset_id;
  if (
    pinned &&
    (!item.asset_id || item.panorama_asset?.snapshot !== item.asset_id)
  )
    return null;
  if (
    !pinned &&
    Object.hasOwn(catalog, item.white_template) &&
    catalog[item.white_template].kind === item.kind
  )
    return item.white_template;

  const id = pinned
    ? item.panorama_asset.catalog_kind
    : item.use_id || item.kind;
  const key = byAsset.get(id);
  if (!key || catalog[key].kind !== item.kind) return null;
  if (!pinned && !item.use_id) {
    if (item.kind === "bed" && item.width < 1.35) return "bedSingle";
    if (item.kind === "cabinet" && item.height < 1.2) return "lowCabinet";
    if (item.kind === "sink" && item.placement_surface === "wall")
      return "wallBasin";
  }
  return key;
}

export function furnitureUse(item, roomKind) {
  const key = whiteFurnitureKey(item);
  if (!key) return;
  const entry = catalog[key];
  if (item.asset_id) return item.panorama_asset.catalog_kind;
  if (entry.catalog.includes(item.use_id)) return item.use_id;
  const defaults = entry.room_defaults?.[roomKind];
  if (defaults?.length === 1) return defaults[0];
  if (entry.catalog.length === 1) return entry.catalog[0];
}

// 同一模板可以有多种用途。明确指定的用途优先，其余按房间类型和尺寸试配。
export function templateStyles(item, roomKind, manual = false) {
  const key = item.white_template;
  if (!Object.hasOwn(catalog, key) || catalog[key].kind !== item.kind)
    return [];
  const entry = catalog[key];
  const use = furnitureUse(item, roomKind);
  if (use) return [use];
  const defaults = entry.room_defaults?.[roomKind];
  if (Array.isArray(defaults)) return defaults;
  if (manual) return entry.catalog;
  return entry.catalog.filter((id) => !Object.hasOwn(entry.uses || {}, id));
}
