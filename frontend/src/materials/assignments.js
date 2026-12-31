import { i18n } from "../i18n/index.js";
import { materialCategories } from "../catalog.js";
import { isCustomMaterial, resolveMaterial } from "./custom.js";

export function materialSelection(
  state,
  materialId,
  category,
  roomId = state.floorTarget || "all",
) {
  if (!Object.hasOwn(materialCategories, category))
    throw Error(i18n.t("placement.unknownMaterialCategory"));
  if (
    materialId !== null &&
    !isCustomMaterial(materialId) &&
    !materialCategories[category].includes(materialId)
  )
    throw Error(i18n.t("placement.materialUnavailableForThisCategory"));
  if (category === "floor" && roomId !== "all") {
    return {
      ...state,
      category,
      floorTarget: roomId,
      roomFloors: { ...state.roomFloors, [roomId]: materialId },
    };
  }
  return {
    ...state,
    category,
    selected: { ...state.selected, [category]: materialId },
    ...(category === "floor" ? { floorTarget: "all", roomFloors: {} } : {}),
  };
}

export function selectedFloor(state, roomId) {
  return Object.hasOwn(state.roomFloors || {}, roomId)
    ? state.roomFloors[roomId]
    : state.selected?.floor;
}

export function applyFloorDraft(document, state, originalRooms = []) {
  const next = structuredClone(document);
  for (const room of next.layout.rooms) {
    const id = selectedFloor(state, room.id);
    if (room.floor_enabled === false) continue;
    if (id == null) {
      const original = originalRooms.find((r) => r.id === room.id);
      if (original && Object.hasOwn(state.roomFloors || {}, room.id)) {
        room.floor_material = original.floor_material || null;
        room.floor_finish = original.floor_finish || "default";
      }
      continue;
    }
    if (!isCustomMaterial(id) && !materialCategories.floor.includes(id))
      throw Error(i18n.t("placement.invalidFloorMaterialChooseAgain"));
    room.floor_material = id;
  }
  return next;
}

export function floorColor(room, fallback) {
  return resolveMaterial(room.floor_material)?.color || fallback;
}

export function applySurfaceDraft(document, state, originalRooms = []) {
  const next = applyFloorDraft(document, state, originalRooms);
  const material = state.selected?.walls;
  if (material != null) {
    if (!materialCategories.walls.includes(material))
      throw Error(i18n.t("placement.invalidWallMaterialChooseAgain"));
    next.layout.walls.forEach((wall) => {
      wall.wall_material = material;
      wall.material_left = null;
      wall.material_right = null;
    });
  }
  return next;
}
