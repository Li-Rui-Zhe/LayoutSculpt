export const selectableModel = (item, requiresImage = true) =>
  Boolean(item) &&
  item.available !== false &&
  (!requiresImage || item.supports_image !== false);

export function chooseModel(catalog, current, requiresImage = true) {
  const items = catalog?.items || [];
  return (
    [current, catalog?.default_model].find((id) =>
      items.some(
        (item) => item.id === id && selectableModel(item, requiresImage),
      ),
    ) ||
    items.find((item) => selectableModel(item, requiresImage))?.id ||
    ""
  );
}

export function chooseEffort(item, saved, preferred) {
  const efforts = item?.efforts || [];
  const defaultEffort =
    [preferred, item?.default_effort].find((value) =>
      efforts.includes(value),
    ) || "";
  return {
    efforts,
    defaultEffort,
    effort: efforts.includes(saved) ? saved : defaultEffort,
  };
}
