import { localError } from "../apiErrors.js";
import { i18n } from "../i18n/index.js";
import { sameDraft } from "../hooks/mergeDraft.js";
import {
  Armchair,
  Lightbulb,
  SquareDashed,
  BrickWall,
  DoorOpen,
  Route,
} from "lucide-react";
import { boundaryNames } from "./balcony.js";
import { openingNames } from "./geometry.js";
import { furnitureName } from "../library/furnitureName.js";

export const tools = [
  ["furniture", Armchair, "versions.furniture"],
  ["walls", BrickWall, "live.wall"],
  ["rooms", SquareDashed, "live.floorSpace"],
  ["openings", DoorOpen, "objects.doorsAndWindows"],
  ["passages", Route, "live.passage"],
  ["lights", Lightbulb, "live.light"],
];
export function objects(doc, type) {
  return type === "furniture" ? doc.furniture.items : doc.layout[type];
}
export function currentDeleteTarget(doc, request) {
  if (!doc || !request) return null;
  const item = objects(doc, request.type)[request.index];
  // An automatic merge can move a different object into the same slot.
  return item && (item.edit_id || item) === request.target ? request : null;
}
export function currentDiyIndex(doc, original) {
  const index = doc.furniture.items.findIndex(
    (item) => original.edit_id && item.edit_id === original.edit_id,
  );
  const target = doc.furniture.items[index];
  if (target?.kind !== "custom" || !sameDraft(target.diy, original.diy))
    throw localError("live.selectionChangedReopenTheEditor");
  if (target.edit_locked)
    throw localError("validation.unlockTheAffectedObjectsFirst");
  return index;
}
export function duplicateFurnitureNames(items) {
  const names = new Set(),
    duplicates = new Set();
  for (const item of items) {
    const name = furnitureName(item);
    if (names.has(name)) duplicates.add(name);
    else names.add(name);
  }
  return duplicates;
}
export function labelFor(item, type, index, duplicates) {
  if (type === "furniture") {
    const name = furnitureName(item);
    return duplicates?.has(name) ? `${name} · #${index + 1}` : name;
  }
  if (type === "lights" || type === "rooms") return item.name;
  if (type === "walls") {
    const kindLabel =
      item.boundary_type && item.boundary_type !== "wall"
        ? boundaryNames[item.boundary_type]
        : item.exterior
          ? i18n.t("structure.exteriorWall")
          : i18n.t("structure.partition");
    return i18n.t("diy.wallLabel", { number: index + 1, length: kindLabel });
  }
  return `${openingNames[item.kind]} ${index + 1}`;
}
