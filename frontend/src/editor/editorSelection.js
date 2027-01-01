export function editorSelection(
  {
    selected,
    multi,
    setSelected,
    setMulti,
    setPendingDelete,
    setQuery,
    tool,
    locked,
  },
  { designMode, reviewing, clearFocus, document, select, item, locate },
) {
  const active = (type, index) =>
    (selected?.type === type && selected.index === index) ||
    (type === "furniture" && multi.includes(index));
  const canSelect = (type) =>
    designMode
      ? type === "walls" || type === "rooms"
      : !reviewing || !["lights", "furniture"].includes(type);
  const clearSelection = () => {
    setSelected(null);
    setMulti([]);
    clearFocus();
    setPendingDelete(null);
  };
  const selectFromCanvas = (target) => {
    if (!target) return clearSelection();
    const { type, index } = target;
    if (!canSelect(type)) return;
    setQuery("");
    if (type === "furniture") {
      const group = document.furniture.items[index]?.edit_group;
      setMulti(
        group
          ? document.furniture.items.flatMap((f, i) =>
              f.edit_group === group ? [i] : [],
            )
          : [],
      );
    }
    select(type, index);
  };
  return {
    canSelect,
    clearSelection,
    selectFromCanvas,
    tool,
    selected,
    item,
    active,
    select,
    locate,
    multi,
    setMulti,
    locked,
  };
}
