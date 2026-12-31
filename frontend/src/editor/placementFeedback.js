import { furnitureName } from "../library/furnitureName.js";
import { i18n } from "../i18n/index.js";
import { furnitureCorners, furnitureSpace } from "./geometry.js";
import {
  furnitureCollision,
  structureObstacles,
  structureCollision,
} from "./placementRules.js";

export function placementInspector(document) {
  if (!document) return () => null;
  const structure = structureObstacles(document.layout);
  const space = furnitureSpace(document.layout);
  return (current, selection) => {
    if (selection?.type !== "furniture") return null;
    const item = current.furniture.items[selection.index];
    if (!item || item.edit_hidden) return null;
    const messages = [];
    if (!space(item)) messages.push(i18n.t("live.outsideAvailableSpace"));
    const hit = structureCollision(item, structure);
    if (hit)
      messages.push(
        hit.kind === "passage"
          ? i18n.t("live.mayBlockDoorway")
          : i18n.t("live.intersectsWall"),
      );
    const other = current.furniture.items.find(
      (f, i) => i !== selection.index && furnitureCollision(item, f),
    );
    if (other)
      messages.push(
        i18n.t("live.overlaps", {
          name: furnitureName(other) || i18n.t("live.otherFurniture"),
        }),
      );
    return {
      corners: furnitureCorners(item),
      warning: !!messages.length,
      text: messages.slice(0, 2).join(" · ") || i18n.t("live.noObviousOverlap"),
      item,
    };
  };
}
