import { roomUse } from "../roomUse.js";
import rules from "../../../shared/space-rules.json" with { type: "json" };
import { i18n } from "../i18n/index.js";
import {
  furnitureCollision,
  structureObstacles,
  structureCollision,
  heightOverlap,
  withinFurnitureLimits,
  validFurnitureDimensions,
  validFurnitureElevation,
  supportsDevice,
} from "../editor/placementRules.js";
import { placementSuggestions } from "./placementSuggestions.js";
import {
  clone,
  center,
  itemFits,
  furnitureSpace,
  round,
} from "../editor/geometry.js";
import { wallPlacement, isWallMounted } from "./wallPlacement.js";
import {
  showerEntranceBlocked,
  showerKinds,
  showerPlacementIssues,
} from "../editor/showerPlacement.js";

export function validateFurnitureTemplate(document, template) {
  if (document.furniture.items.length >= rules.maxFurniture)
    throw Error(i18n.t("placement.furnitureLimit"));
  if (!withinFurnitureLimits(document.furniture.items, [template]))
    throw Error(i18n.t("placement.totalPartLimit"));
  if (!validFurnitureElevation(template))
    throw Error(i18n.t("validation.furnitureElevationMustBe03"));
  if (!validFurnitureDimensions(template))
    throw Error(i18n.t("placement.widthAndDepthMustBe0"));
}

function mountingWalls(structure, template) {
  return structure
    .filter((part) => part.kind === "wall" && heightOverlap(template, part))
    .map((part) => part.polygon);
}

function blockedByFurniture(document, item) {
  return document.furniture.items.some((other) =>
    furnitureCollision(item, other),
  );
}

function blocksExistingShower(document, item) {
  if (item.kind === "rug" || (item.elevation || 0) >= rules.showerClearHeight)
    return false;
  const next = {
    ...document,
    furniture: {
      ...document.furniture,
      items: [...document.furniture.items, item],
    },
  };
  return document.furniture.items.some((f) => {
    if (f.edit_hidden || !showerKinds.includes(f.kind)) return false;
    return showerEntranceBlocked(f, next) && !showerEntranceBlocked(f, document);
  });
}

export function placeLibraryFurniture(document, template, preferredRoomId) {
  validateFurnitureTemplate(document, template);
  let rooms = document.layout.rooms
    .filter((r) => !r.edit_hidden)
    .sort(
      (a, b) =>
        Number(b.id === preferredRoomId) - Number(a.id === preferredRoomId),
    );
  if (!rooms.length)
    throw Error(i18n.t("draft.createASpaceBeforePlacingFurniture"));
  if (showerKinds.includes(template.kind)) {
    rooms = preferredRoomId
      ? rooms.filter((room) => room.id === preferredRoomId)
      : rooms.filter((room) =>
          ["bathroom", "shower_room"].includes(roomUse(document.layout, room)),
        );
    if (!rooms.length) throw Error(i18n.t("placement.selectARoomForTheShower"));
  }
  const structure = structureObstacles(document.layout);
  if (isWallMounted(template)) {
    const next = clone(document);
    next.furniture.items.push(
      wallPlacement(
        document,
        template,
        rooms,
        mountingWalls(structure, template),
        null,
        (item) =>
          !blocksExistingShower(document, item) &&
          !blockedByFurniture(document, item) &&
          !structureCollision(item, structure),
      ),
    );
    return next;
  }
  for (const room of rooms) {
    for (const point of placementSuggestions(document, template, room.id)) {
      const result = furniturePlacementAt(
        document,
        template,
        point,
        point.rotation,
      );
      if (result.valid && result.item.room_id === room.id) {
        const next = clone(document);
        next.furniture.items.push(result.item);
        return next;
      }
    }
    if (template.placement_surface === "countertop") continue;
    const minX = Math.min(...room.polygon.map((p) => p.x)),
      maxX = Math.max(...room.polygon.map((p) => p.x));
    const minY = Math.min(...room.polygon.map((p) => p.y)),
      maxY = Math.max(...room.polygon.map((p) => p.y));
    const midpoint = center(room.polygon),
      points = [midpoint];
    const step = Math.max(0.2, (maxX - minX) / 60, (maxY - minY) / 60);
    for (let x = minX + step / 2; x < maxX; x += step)
      for (let y = minY + step / 2; y < maxY; y += step) points.push({ x, y });
    points.sort(
      (a, b) =>
        Math.hypot(a.x - midpoint.x, a.y - midpoint.y) -
        Math.hypot(b.x - midpoint.x, b.y - midpoint.y),
    );
    for (const rotation of showerKinds.includes(template.kind)
      ? [0, 90, 180, 270]
      : [0, 90])
      for (const point of points) {
        const item = {
          ...clone(template),
          room_id: room.id,
          x: round(point.x),
          y: round(point.y),
          rotation,
        };
        if (!itemFits(item, room)) continue;
        if (
          structureCollision(item, structure) ||
          blockedByFurniture(document, item)
        )
          continue;
        if (
          showerPlacementIssues(item, document).length ||
          blocksExistingShower(document, item)
        )
          continue;
        const next = clone(document);
        next.furniture.items.push(item);
        return next;
      }
  }
  if (template.placement_surface === "countertop")
    throw Error(i18n.t("placement.placeOnALargeEnoughTabletop"));
  throw Error(
    showerKinds.includes(template.kind)
      ? i18n.t("placement.noShowerPositionMeetsSolidWall")
      : i18n.t("placement.insufficientSpaceMoveFurnitureOrReduce"),
  );
}

// 手动落点绝不退回其他房间或移动到远处；预览和确认使用同一套规则。
export function furniturePlacementAt(document, template, point, rotation = 0) {
  let item = {
    ...clone(template),
    x: round(point.x),
    y: round(point.y),
    rotation,
  };
  try {
    validateFurnitureTemplate(document, template);
    if (![point.x, point.y, rotation].every(Number.isFinite))
      throw Error(i18n.t("placement.invalidPlacementCoordinates"));
    const structure = structureObstacles(document.layout);
    if (isWallMounted(template)) {
      item = wallPlacement(
        document,
        template,
        document.layout.rooms,
        mountingWalls(structure, template),
        point,
        (candidate) =>
          !blockedByFurniture(document, candidate) &&
          !structureCollision(candidate, structure),
      );
    }
    const room = furnitureSpace(document.layout)(item);
    if (!room)
      throw Error(i18n.t("placement.furnitureExtendsBeyondTheRoomMove"));
    item.room_id = room.id;
    if (template.placement_surface === "countertop") {
      const support = document.furniture.items.find((other) =>
        supportsDevice(other, item),
      );
      if (!support)
        throw Error(i18n.t("placement.placeOnALargeEnoughTabletop"));
      item.elevation = round((support.elevation || 0) + support.height);
    }
    if (
      structureCollision(item, structure) ||
      blockedByFurniture(document, item)
    )
      throw Error(i18n.t("placement.overlapsFurnitureWallOrDoorwayChoose"));
    const issues = showerPlacementIssues(item, document);
    if (issues.length) throw Error(issues[0]);
    // 新家具也不能挡住已有淋浴区的入口。
    if (blocksExistingShower(document, item))
      throw Error(i18n.t("placement.leaveTheShowerEntranceClear"));
    return {
      item,
      valid: true,
      message: i18n.t("placement.validLocationClickToPlace"),
    };
  } catch (error) {
    return { item, valid: false, message: error.message };
  }
}

export function commitFurniturePlacement(
  document,
  template,
  point,
  rotation = 0,
) {
  const result = furniturePlacementAt(document, template, point, rotation);
  if (!result.valid) throw Error(result.message);
  const next = clone(document);
  next.furniture.items.push(result.item);
  return next;
}
