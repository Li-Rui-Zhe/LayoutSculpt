import { localError } from "../apiErrors.js";
export function applySurface(document, request) {
  const type =
    request.category === "floor"
      ? "rooms"
      : request.category === "walls"
        ? "walls"
        : null;
  if (!type || !request.materialId)
    throw localError("placement.incompleteMaterialSettingsSelectAgain");
  const next = structuredClone(document);
  const index = next.layout[type].findIndex(
    (item) => item.id === request.targetId,
  );
  const item = next.layout[type][index];
  if (!item || item.edit_hidden)
    throw localError("placement.targetChangedSelectARoomOr");
  if (item.edit_locked)
    throw localError("placement.unlockTheTargetBeforeApplyingA");
  if (type === "rooms") item.floor_material = request.materialId;
  else if (request.side === "both") {
    item.wall_material = request.materialId;
    item.material_left = null;
    item.material_right = null;
  } else if (["left", "right"].includes(request.side))
    item[`material_${request.side}`] = request.materialId;
  else throw localError("placement.chooseAWallSide");
  return { document: next, selection: { type, index } };
}
