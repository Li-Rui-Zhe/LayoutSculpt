import { roomUse } from "../roomUse.js";
import { furnitureName } from "../library/furnitureName.js";
import { editIds, normalizeDesign } from "../editor/objectIdentity.js";
import { i18n, localizedLabels } from "../i18n/index.js";
const groups = [
  ["rooms", "versions.spaces"],
  ["walls", "versions.walls"],
  ["openings", "versions.doorsWindowsAndPassages"],
  ["furniture", "versions.furniture"],
  ["lights", "versions.lights"],
  ["presentation_layers", "versions.decor"],
];
const labels = localizedLabels({
  x: "versions.position",
  y: "versions.position",
  elevation: "versions.heightAboveFloor",
  rotation: "structure.orientation",
  width: "furnishing.width",
  depth: "furnishing.depth",
  height: "furnishing.height",
  name: "versions.name",
  auto_name: "versions.name",
  kind: "openings.type",
  intended_use: "structure.roomUse",
  polygon: "versions.boundary",
  start: "versions.endpoints",
  end: "versions.endpoints",
  offset: "versions.mountingPosition",
  bottom: "versions.heightAboveFloor",
  wall_id: "versions.hostWall",
  room_id: "furnishing.space",
  asset_id: "versions.style",
  floor_material: "diy.floor",
  wall_material: "diy.wall",
  material_left: "structure.sideA",
  material_right: "structure.sideB",
  angle: "versions.swingAngle",
  parent_furniture_id: "versions.links",
  parent_wall_id: "versions.links",
  visible: "versions.visibility",
  edit_hidden: "versions.visibility",
});
const versionPolicy = {
  ignore: (key) => ["edit_group", "edit_locked", "edit_id"].includes(key),
  number: (value) => Math.round(value * 1e6) / 1e6,
};

function comparable(value) {
  return JSON.stringify(normalizeDesign(value ?? null, versionPolicy));
}

function versionIndex(layout) {
  const document = { layout, furniture: { items: layout.furniture || [] } };
  const ids = editIds(document, true);
  return (items) =>
    new Map(items.map((item) => [item.id || ids.get(item), item]));
}

export function versionChanges(before, after) {
  const changes = [];
  const indexBefore = versionIndex(before);
  const indexAfter = versionIndex(after);
  for (const [key, labelKey] of groups) {
    const label = i18n.t(labelKey);
    const displayName = (item) =>
      key === "furniture" ? furnitureName(item) : item.name;
    const a = before[key] || [],
      b = after[key] || [];
    const old = indexBefore(a);
    const fresh = indexAfter(b);
    for (const [id, item] of fresh) {
      const prior = old.get(id),
        name = displayName(item) || `${label} ${b.indexOf(item) + 1}`;
      if (!prior) {
        changes.push({
          name,
          categoryId: key,
          category: label,
          action: i18n.t("versions.added"),
          fields: [],
        });
        continue;
      }
      const fields = [
        ...new Set([...Object.keys(prior), ...Object.keys(item)]),
      ].filter(
        (k) =>
          !versionPolicy.ignore(k) &&
          comparable(prior[k]) !== comparable(item[k]),
      );
      if (
        key === "rooms" &&
        !fields.includes("kind") &&
        roomUse(before, prior) !== roomUse(after, item)
      )
        fields.push("intended_use");
      if (fields.length)
        changes.push({
          name,
          categoryId: key,
          category: label,
          action: i18n.t("versions.edited"),
          fields: [
            ...new Set(
              fields.map(
                (k) => labels[k] || i18n.t("versions.otherProperties"),
              ),
            ),
          ],
        });
    }
    for (const [id, item] of old)
      if (!fresh.has(id))
        changes.push({
          name: displayName(item) || label,
          categoryId: key,
          category: label,
          action: i18n.t("versions.removed"),
          fields: [],
        });
  }
  return changes;
}
