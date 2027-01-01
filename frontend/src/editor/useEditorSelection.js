import { useState, useEffect } from "react";
import { currentDeleteTarget, objects } from "./editorObjects.js";
import { round, center } from "./layoutGeometry.js";

// Keep selection, group picking, and commands targeting the current selection together.
export function useEditorSelection(draft, designMode, reviewing) {
  const [multi, setMulti] = useState([]);
  const locked = draft.document
    ? ["furniture", "walls", "rooms", "openings", "lights"].flatMap((type) =>
        objects(draft.document, type).flatMap((item, index) =>
          item.edit_locked ? [`${type}:${index}`] : [],
        ),
      )
    : [];
  const toggleLock = () =>
    draft.commit((next) => {
      const value = objects(next, selected.type)[selected.index];
      value.edit_locked = !value.edit_locked;
      return next;
    }, false);
  const initialTool =
    designMode === "floor"
      ? "rooms"
      : designMode === "walls" || reviewing
        ? "walls"
        : "furniture";
  const [tool, setTool] = useState(initialTool),
    [selected, setSelected] = useState(
      designMode || reviewing ? { type: initialTool, index: 0 } : null,
    );
  const [query, setQuery] = useState("");
  const [drawing, setDrawing] = useState(null),
    [deleteRequest, setPendingDelete] = useState(null);
  const pendingDelete = currentDeleteTarget(draft.document, deleteRequest);
  const [deleteFurniture, setDeleteFurniture] = useState(false),
    [splitAxis, setSplitAxis] = useState("x"),
    [splitAt, setSplitAt] = useState(0);
  useEffect(() => {
    if (deleteRequest && !pendingDelete) {
      setPendingDelete(null);
      setSelected(null);
      setMulti([]);
    }
  }, [deleteRequest, pendingDelete]);
  useEffect(() => {
    setPendingDelete(null);
    setDeleteFurniture(false);
    if (draft.document && selected?.type === "rooms") {
      const room = draft.document.layout.rooms[selected.index];
      if (room) setSplitAt(round(center(room.polygon)[splitAxis]));
    }
  }, [selected?.type, selected?.index, splitAxis]);
  return {
    selected,
    setSelected,
    multi,
    setMulti,
    tool,
    setTool,
    query,
    setQuery,
    drawing,
    setDrawing,
    pendingDelete,
    setPendingDelete,
    deleteFurniture,
    setDeleteFurniture,
    splitAxis,
    setSplitAxis,
    splitAt,
    setSplitAt,
    locked,
    toggleLock,
  };
}
