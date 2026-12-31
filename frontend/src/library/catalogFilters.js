import { matchesTerms } from "../text.js";
import { i18n } from "../i18n/index.js";
import presets from "../../../assets/furniture/style-presets.json" with { type: "json" };
import { furnitureLabel, facetLabel } from "./catalogLabels.js";

function styleCodes(item) {
  return [
    ...new Set(
      [
        item.style,
        ...(item.styles || []).filter((id) =>
          Object.hasOwn(presets.styles, id),
        ),
      ].filter(Boolean),
    ),
  ];
}

export const roomOrder = [
  "living",
  "bedroom",
  "dining",
  "study",
  "kids",
  "entry",
  "kitchen",
  "bathroom",
  "balcony",
  "decor",
];

export function inRoom(item, room) {
  return (
    room === "all" ||
    item.category === room ||
    Boolean(item.rooms?.includes(room))
  );
}

export function matchesCatalog(
  item,
  {
    source = "all",
    category = "all",
    family = "all",
    style = "all",
    query = "",
    maxWidth = "",
  } = {},
) {
  if (
    (source !== "all" && item.source !== source) ||
    !inRoom(item, category) ||
    (family !== "all" && item.family !== family) ||
    (maxWidth && !(item.dimensions?.[0] <= Number(maxWidth)))
  )
    return false;
  const styles = styleCodes(item);
  if (style !== "all" && !styles.includes(style)) return false;
  if (!query.trim()) return true;
  const translated = furnitureLabel(item, "en");
  const labels = [
    item.family,
    item.category,
    ...(item.rooms || []),
    ...styles,
    ...(item.source === "builtin" ? [item.variant, ...(item.tags || [])] : []),
  ];
  const fields = [
    translated.name,
    translated.variant,
    item.name,
    item.filename,
    item.variant,
    ...(item.tags || []),
    ...labels.flatMap((value) => [
      facetLabel(value, "zh"),
      facetLabel(value, "en"),
    ]),
  ];
  return matchesTerms(query, fields);
}

export function catalogFacets(
  items,
  source,
  category = "all",
  language = i18n.language,
) {
  const scope = items.filter((i) => source === "all" || i.source === source);
  const byLabel = (a, b) =>
    facetLabel(a, language).localeCompare(facetLabel(b, language), language);
  const codes = (values) => [...new Set(values.filter(Boolean))];
  const rooms = codes(
    scope.flatMap((i) => (i.rooms?.length ? i.rooms : [i.category])),
  );
  const rank = (id) => {
    const index = roomOrder.indexOf(id);
    return index < 0 ? roomOrder.length : index;
  };
  rooms.sort((a, b) => rank(a) - rank(b) || byLabel(a, b));
  const scoped = scope.filter((i) => inRoom(i, category));
  return {
    rooms,
    families: codes(scoped.map((i) => i.family)).sort(byLabel),
    styles: codes(scoped.flatMap(styleCodes)).sort(byLabel),
  };
}

export function fileSizeLabel(bytes) {
  if (bytes == null) return i18n.t("utility.readAfterPreview");
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

export const dimensionLabel = (item) =>
  item.dimensions
    ? item.dimensions.map((n) => Math.round(n * 100)).join(" × ") + " cm"
    : i18n.t("utility.dimensionsPending");
