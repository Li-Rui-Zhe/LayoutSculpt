import { i18n } from "../i18n/index.js";
const collections = (doc) => [
  ["furniture", doc.furniture.items],
  ...["walls", "rooms", "openings", "lights"].map((k) => [
    k,
    doc.layout[k] || [],
  ]),
];
export function editIds(document, initial) {
  const groups = collections(document);
  // A missing ID must never claim an existing attachment target later in the list.
  const reserved = new Set();
  for (const [, items] of groups)
    for (const item of items)
      if (item.edit_id) reserved.add(item.edit_id);
  const seen = new Set();
  const ids = new Map();
  for (const [type, items] of groups)
    items.forEach((item, i) => {
      let id = item.edit_id;
      if (!id || seen.has(id)) {
        const stable = item.id && /^[a-zA-Z0-9_.:-]+$/.test(item.id);
        const base = initial
          ? `${type}-${stable ? item.id : i}`
          : crypto.randomUUID();
        id = base;
        let suffix = 1;
        while (reserved.has(id) || seen.has(id)) id = `${base}-${suffix++}`;
      }
      seen.add(id);
      ids.set(item, id);
    });
  return ids;
}

export function identifyObjects(document, initial = false) {
  for (const [item, id] of editIds(document, initial))
    if (item.edit_id !== id) item.edit_id = id;
  return document;
}
export function lockedChange(previous, next) {
  const key = lockedChangeKey(previous, next);
  return key ? i18n.t(key) : "";
}
export function lockedChangeKey(previous, next) {
  for (const [type, items] of collections(previous)) {
    const values = new Map(
      collections(next)
        .find(([key]) => key === type)[1]
        .map((i) => [i.edit_id, i]),
    );
    for (const item of items.filter((i) => i.edit_locked)) {
      const after = values.get(item.edit_id);
      if (!after) return "validation.unlockTheAffectedObjectsFirst";
      const { edit_locked: beforeLock, ...before } = item,
        { edit_locked: afterLock, ...rest } = after;
      if (JSON.stringify(before) !== JSON.stringify(rest))
        return "validation.unlockLinkedOrGroupedObjectsBefore";
    }
  }
  return "";
}

// room_uses 的键是用户数据中的房间 ID，不能按编辑字段名过滤。
export function normalizeDesign(value, policy, field) {
  if (Array.isArray(value))
    return value.map((item) => normalizeDesign(item, policy));
  if (value && typeof value === "object")
    return Object.fromEntries(
      Object.keys(value)
        .filter((key) => field === "room_uses" || !policy.ignore(key))
        .sort()
        .map((key) => [key, normalizeDesign(value[key], policy, key)]),
    );
  return typeof value === "number" && policy.number
    ? policy.number(value)
    : value;
}

const draftPolicy = { ignore: (key) => key.startsWith("edit_") };
export function designFingerprint(value) {
  return normalizeDesign(value, draftPolicy);
}
