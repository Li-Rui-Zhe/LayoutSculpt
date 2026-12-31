// API limits count Unicode code points. Keep whole graphemes when shortening text.
const segments =
  typeof Intl.Segmenter === "function"
    ? new Intl.Segmenter(undefined, { granularity: "grapheme" })
    : null;

export function textLength(value) {
  return Array.from(value).length;
}

export function limitText(value, limit) {
  const text = value.toWellFormed?.() ?? value;
  if (text.length <= limit) return text;
  if (!segments) return Array.from(text).slice(0, limit).join("");
  let remaining = limit;
  for (const { segment, index } of segments.segment(text)) {
    remaining -= textLength(segment);
    if (remaining < 0) return text.slice(0, index);
  }
  return text;
}

// Normalize only search keys. The original name and all IDs stay intact.
export function searchKey(text) {
  return text.normalize("NFKC").trim().toLowerCase();
}

export function matchesTerms(query, fields) {
  const needle = searchKey(query);
  if (!needle) return true;
  const text = searchKey(fields.filter(Boolean).join(" "));
  return needle.split(/\s+/).every((word) => text.includes(word));
}
