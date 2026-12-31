import { useEffect, useRef } from "react";
import { applySurface } from "./applySurface.js";
import { applySurfaceDraft } from "../materials/assignments.js";

// 在当前项目的草稿可编辑后再处理外部操作。每次只从最新草稿应用一条，避免互相覆盖。
export function useEditorRequest({
  pendingEdit,
  active,
  draft,
  setError,
  onSurfaceSelected,
  applyBoundary,
  placeFromLibrary,
}) {
  const consumed = useRef(null);
  useEffect(() => {
    if (!pendingEdit || !active || !draft.document || draft.restoreConflict)
      return;
    const { kind, request, done } = pendingEdit;
    if (consumed.current === request.id) return;
    consumed.current = request.id;
    try {
      if (kind === "surface") {
        const result = applySurface(draft.document, request);
        draft.commit(result.document, false);
        onSurfaceSelected(
          result.selection,
          result.selection.type === "walls" ? request.side : null,
        );
      } else if (kind === "floor") {
        const { state } = request;
        const next = applySurfaceDraft(
          draft.document,
          state,
          draft.base?.layout.rooms,
        );
        draft.commit(next, false);
        const type = state.category === "walls" ? "walls" : "rooms";
        const index =
          type === "walls"
            ? 0
            : next.layout.rooms.findIndex(
                (room) => room.id === state.floorTarget,
              );
        onSurfaceSelected({ type, index: Math.max(0, index) });
      } else if (kind === "boundary") {
        applyBoundary(draft.document, request);
      } else if (kind === "placement") {
        placeFromLibrary(request.template);
      }
      setError("");
    } catch (error) {
      setError(error);
    }
    done?.();
  }, [
    pendingEdit,
    active,
    draft,
    applyBoundary,
    placeFromLibrary,
    onSurfaceSelected,
    setError,
  ]);
}
