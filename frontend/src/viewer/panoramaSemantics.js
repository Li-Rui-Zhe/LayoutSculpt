import {
  furnitureUse,
  furnitureUseLabels,
  isClothesCabinet,
  whiteFurnitureCatalog,
  whiteFurnitureKey,
} from "../../../shared/white-model/templates.js";

export function panoramaFurnitureInfo(data, item, roomName = "") {
  const { furniture_name, furniture_kind, room_id, asset_id } = data;
  // 编辑前后可能有旧布局和新 GLB 同时存在，拒绝借用不同物件的用途。
  if (
    (item?.room_id && item.room_id !== room_id) ||
    (furniture_kind && item?.kind && furniture_kind !== item.kind) ||
    (asset_id?.startsWith("snapshot:") && asset_id !== item?.asset_id)
  )
    item = null;
  const kind = furniture_kind || item?.kind;
  const name = furniture_name || item?.name || "";
  const label = Array.from(name).slice(0, 80).join("");
  if (
    data.diy_part_id ||
    item?.diy ||
    item?.size_reference ||
    kind === "custom"
  )
    return { kind, label };
  const source = item || {
    kind,
    name,
    asset_id,
    white_template: data.white_template,
  };
  const key = whiteFurnitureKey(source);
  if (!key) return { kind, label };
  const template = whiteFurnitureCatalog[key];
  const builtin = template.catalog.includes(data.builtin_kind)
    ? data.builtin_kind
    : null;
  const use =
    furnitureUseLabels.get(builtin) ||
    furnitureUseLabels.get(furnitureUse(source, roomName));
  let guideLabel = use || template.label;
  if (!use && key === "wardrobe")
    guideLabel = isClothesCabinet(name, roomName) ? "衣物收纳柜" : "收纳柜";
  if (
    !use &&
    key === "lowCabinet" &&
    !/餐厅|餐边|dining/i.test(name + roomName)
  )
    guideLabel = "收纳矮柜";
  return { kind, label: label || guideLabel, guideLabel };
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
      const label =
        item.room === roomId
          ? name
          : "邻室·" + Array.from(name).slice(0, 77).join("");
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
