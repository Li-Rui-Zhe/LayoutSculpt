import { i18n } from "../i18n/index.js";
export function applySurface(document, request) {
  const type =
    request.category === "floor"
      ? "rooms"
      : request.category === "walls"
        ? "walls"
        : null;
  if (!type || !request.materialId)
    throw Error(i18n.t("placement.incompleteMaterialSettingsSelectAgain"));
  const next = structuredClone(document);
  const index = next.layout[type].findIndex(
    (item) => item.id === request.targetId,
  );
  const item = next.layout[type][index];
  if (!item || item.edit_hidden)
    throw Error(i18n.t("placement.targetChangedSelectARoomOr"));
  if (item.edit_locked)
    throw Error(i18n.t("placement.unlockTheTargetBeforeApplyingA"));
  if (type === "rooms") item.floor_material = request.materialId;
  else if (request.side === "both") {
    item.wall_material = request.materialId;
    item.material_left = null;
    item.material_right = null;
  } else if (["left", "right"].includes(request.side))
    item[`material_${request.side}`] = request.materialId;
  else throw Error(i18n.t("placement.chooseAWallSide"));
  return { document: next, selection: { type, index } };
}
