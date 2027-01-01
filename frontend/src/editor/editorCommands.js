import { drawStructure } from "./drawStructure.ts";
import { removeObject } from "./geometry.js";

export function deletionCommands(
  {
    locked,
    selected,
    setPendingDelete,
    setDeleteFurniture,
    pendingDelete,
    deleteFurniture,
    setSelected,
    setMulti,
  },
  { item, busy, draft, setError },
) {
  const remove = () => {
    if (!item || busy || locked.includes(`${selected.type}:${selected.index}`))
      return;
    setPendingDelete({ ...selected, target: item.edit_id || item });
    setDeleteFurniture(false);
  };
  const confirmRemove = () => {
    try {
      draft.commit(
        removeObject(draft.document, pendingDelete, deleteFurniture),
      );
      setSelected(null);
      setMulti([]);

      setPendingDelete(null);
      setError("");
    } catch (e) {
      setError(e);
    }
  };
  return { remove, confirmRemove };
}

export function drawingCommands(
  { drawing, setDrawing, setPendingDelete, setSelected },
  {
    cancelPlacement,
    cancelOpening,
    navigation,
    setError,
    busy,
    draft,
    t,
    select,
  },
) {
  const startDrawing = (type) => {
    cancelPlacement();
    cancelOpening();
    setDrawing({ type, points: [] });
    setPendingDelete(null);
    setSelected(null);
    navigation.reset();
    setError("");
  };
  const finishDrawing = (points = drawing?.points) => {
    if (!drawing || busy) return;
    try {
      const next = drawStructure(draft.document, drawing.type, points, t);
      const created = next.layout[drawing.type];
      select(drawing.type, created.length - 1, created.at(-1));
      draft.commit(next);
      setDrawing(null);
      setError("");
    } catch (e) {
      setError(e);
    }
  };
  return { startDrawing, finishDrawing };
}
