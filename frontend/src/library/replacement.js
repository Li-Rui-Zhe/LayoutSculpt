import { i18n } from "../i18n/index.js";
import { clone, furnitureSpace } from "../editor/geometry.js";
import {
  templateStyles,
  whiteFurnitureCatalog,
} from "../../../shared/white-model/templates.js";
import {
  furniturePlacementAt,
  validateFurnitureTemplate,
} from "./placement.js";

export function replacementCandidates(items, current, archived = [], room) {
  const available = items.filter(
    (i) => i.placeable && !i.archived && !archived.includes(i.id),
  );
  if (current.white_template && !current.asset_id) {
    const template = whiteFurnitureCatalog[current.white_template];
    const surface =
      current.placement_surface || template?.placement_surface || "floor";
    const ids = templateStyles(current, room?.kind, true);
    return available.filter(
      (asset) =>
        ids.includes(asset.catalog_kind) &&
        asset.furniture_kind === current.kind &&
        (asset.placement_surface || "floor") === surface,
    );
  }
  const snapshot = current.panorama_asset;
  const catalogId =
    snapshot?.snapshot === current.asset_id ? snapshot?.catalog_kind : null;
  const source = items.find((i) =>
    catalogId
      ? i.catalog_kind === catalogId
      : current.source_asset_id && i.id === current.source_asset_id,
  );
  const family = source?.family || current.asset_family;
  return available.filter((i) => {
    if (family) return i.family === family;
    const kind = i.furniture_kind || i.kind;
    if (current.kind === "model" || current.kind === "custom")
      return i.source === "imported" || i.source === "diy";
    return kind === current.kind;
  });
}

export function replaceFurniture(document, index, template) {
  const previous = document.furniture.items[index];
  if (!previous)
    throw Error(i18n.t("replacement.missing"));
  if (previous.edit_locked)
    throw Error(i18n.t("replacement.locked"));
  const without = clone(document);
  without.furniture.items.splice(index, 1);
  const nextItem = {
    ...clone(template),
    x: previous.x,
    y: previous.y,
    rotation: previous.rotation,
    room_id: previous.room_id,
    elevation: previous.elevation ?? 0,
    ...(!previous.auto_name && previous.name && {
      name: previous.name,
      auto_name: false,
    }),
    edit_id: previous.edit_id,
    parent_furniture_id: previous.parent_furniture_id,
    edit_group: previous.edit_group,
    edit_locked: previous.edit_locked ?? false,
    edit_hidden: previous.edit_hidden ?? false,
  };
  validateFurnitureTemplate(without, nextItem);
  const room = document.layout.rooms.find((r) => r.id === previous.room_id);
  if (!room || !furnitureSpace(document.layout)(nextItem))
    throw Error(i18n.t("replacement.tooBig"));
  // 原位置校验不做自动移位；隐含的墙面吸附也不得改变用户的位置与朝向。
  const check = furniturePlacementAt(
    without,
    nextItem,
    previous,
    previous.rotation,
  );
  if (!check.valid) throw Error(check.message);
  const turn = Math.abs(check.item.rotation - previous.rotation) % 360;
  if (
    Math.abs(check.item.x - previous.x) > 0.002 ||
    Math.abs(check.item.y - previous.y) > 0.002 ||
    Math.min(turn, 360 - turn) > 0.002
  )
    throw Error(i18n.t("replacement.cannotInstall"));
  const next = clone(document);
  next.furniture.items[index] = nextItem;
  return next;
}
