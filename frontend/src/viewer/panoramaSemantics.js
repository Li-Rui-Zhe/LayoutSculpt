import { limitText } from "../text.js";
import { furnitureName } from "../library/furnitureName.js";
import {
  furnitureUse,
  furnitureUseLabels,
  whiteFurnitureCatalog,
  whiteFurnitureKey,
} from "../../../shared/white-model/templates.js";

export function panoramaFurnitureInfo(data, item, roomKind) {
  const { furniture_name, furniture_kind, room_id, asset_id } = data;
  // 编辑前后可能有旧布局和新 GLB 同时存在，拒绝借用不同物件的用途。
  if (
    (item?.room_id && item.room_id !== room_id) ||
    (furniture_kind && item?.kind && furniture_kind !== item.kind) ||
    (asset_id?.startsWith("snapshot:") && asset_id !== item?.asset_id)
  )
    item = null;
  const kind = furniture_kind || item?.kind;
  const source = item || {
    kind,
    name: furniture_name,
    auto_name: data.auto_name,
    asset_id,
    panorama_asset:
      asset_id && data.builtin_kind
        ? { snapshot: asset_id, catalog_kind: data.builtin_kind }
        : undefined,
    white_template: data.white_template,
    use_id: data.use_id,
  };
  const label = limitText(furnitureName(source) || furniture_name || "", 80);
  if (
    data.diy_part_id ||
    item?.diy ||
    item?.size_reference ||
    kind === "custom"
  )
    return { kind, label };
  const key = whiteFurnitureKey(source);
  if (!key) return { kind, label };
  const template = whiteFurnitureCatalog[key];
  const builtin = template.catalog.includes(data.builtin_kind)
    ? data.builtin_kind
    : null;
  const use =
    furnitureUseLabels.get(builtin) ||
    furnitureUseLabels.get(furnitureUse(source, roomKind));
  const guideLabel = (use || template.label).en;
  return { kind, label: label || guideLabel, guideLabel, template: key };
}

// 位置来自同一条可见射线。跨房间借用参考图时也携带原物件的用途。
export function panoramaLandmarks(
  subjects,
  anchors,
  objects,
  rotation,
  roomId,
) {
  const result = [];
  const represented = new Set();
  for (const { index, x } of anchors) {
    const item = objects.get(index);
    const name = item?.guideLabel || item?.label;
    if (name) {
      const label = limitText(
        item.room === roomId ? name : "Adjacent room: " + name,
        80,
      );
      result.push({ label, x });
    }
    represented.add(index);
  }
  for (const { index, guideLabel, label, yaw } of subjects) {
    if (represented.has(index)) continue;
    const angle = yaw - rotation;
    const x = Math.round(
      50 + (Math.atan2(Math.sin(angle), Math.cos(angle)) * 50) / Math.PI,
    );
    result.push({ label: guideLabel || label, x });
  }
  return result.slice(0, 32);
}
