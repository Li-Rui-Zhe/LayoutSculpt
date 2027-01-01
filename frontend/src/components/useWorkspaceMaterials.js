import { useEffect, useRef } from "react";
import { materialSelection } from "../materials/assignments.js";

export function useWorkspaceMaterials({
  id,
  rooms,
  onMaterialContext,
  materialRequest,
  update,
  setPanel,
  setTab,
  setInspectorOpen,
  onMaterialConsumed,
}) {
  useEffect(() => {
    onMaterialContext?.({ id, rooms });
  }, [id, rooms, onMaterialContext]);
  const lastMaterialRequest = useRef(null);
  useEffect(() => {
    if (!materialRequest || lastMaterialRequest.current === materialRequest.id)
      return;
    if (materialRequest.edit) {
      setTab("edit");
      return;
    }
    lastMaterialRequest.current = materialRequest.id;
    update((s) =>
      materialSelection(
        s,
        materialRequest.materialId,
        materialRequest.category,
        materialRequest.roomId,
      ),
    );
    setPanel("design");
    setTab("design");
    setInspectorOpen(true);
    onMaterialConsumed?.();
  }, [
    materialRequest,
    update,
    onMaterialConsumed,
    setPanel,
    setTab,
    setInspectorOpen,
  ]);
  const selectMaterial = (material, category) =>
    update((s) =>
      materialSelection(
        s,
        material.id,
        category,
        rooms.some((r) => r.id === s.floorTarget) ? s.floorTarget : "all",
      ),
    );
  return selectMaterial;
}
