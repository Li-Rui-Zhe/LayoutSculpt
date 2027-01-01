import { materialLabel } from "../materials/labels.js";
import { i18n, localizedLabels } from "../i18n/index.js";
export const SURFACE_MODES = ["ai", "draw", "preset", "upload"];
export const MODE_LABELS = localizedLabels({
  ai: "surfaces.generateWithAi",
  draw: "surfaces.draw",
  preset: "surfaces.useASample",
  upload: "surfaces.uploadImage",
});

export function emptySurface(category, mode) {
  const label = category === "walls" ? i18n.t("diy.wall") : i18n.t("diy.floor");
  return {
    name: i18n.t("surfaces.myMaterialLabel", {
      surface: label,
      modeLabel:
        mode === "draw"
          ? i18n.t("surfaces.drawing")
          : mode === "ai"
            ? " AI"
            : "",
    }),
    category,
    base_id: "",
    color: "#ffffff",
    repeat: 1,
    rotation: 0,
    roughness: 0.8,
    origin: mode,
  };
}

export function sourceRecipe(previous, source, reset = true) {
  return {
    ...previous,
    base_id: source.id,
    origin: source.origin,
    ...(reset
      ? {
          color: "#ffffff",
          repeat: 1,
          rotation: 0,
          optics: source.optics ?? null,
        }
      : {}),
  };
}

export function restoreSurfaces(category, bases, stored) {
  const drafts = Object.fromEntries(
    SURFACE_MODES.map((mode) => [mode, emptySurface(category, mode)]),
  );
  drafts.preset = {
    ...drafts.preset,
    base_id: bases[0].id,
    name: i18n.t("surfaces.custom", {
      name: materialLabel(bases[0], i18n.language).name,
    }),
    color: bases[0].color,
    roughness: bases[0].roughness ?? 0.8,
  };
  const valid = (value) =>
    value &&
    value.category === category &&
    (value.base_id === "" ||
      bases.some((m) => m.id === value.base_id) ||
      /^(source|texture):[a-f0-9]{64}$/.test(value.base_id)) &&
    typeof value.name === "string" &&
    /^#[a-f0-9]{6}$/i.test(value.color) &&
    Number.isInteger(value.repeat) &&
    value.repeat >= 1 &&
    value.repeat <= 6 &&
    [0, 90, 180, 270].includes(value.rotation) &&
    Number.isFinite(value.roughness) &&
    value.roughness >= 0 &&
    value.roughness <= 1 &&
    (value.optics == null ||
      [
        ["transmission", 0, 1],
        ["metalness", 0, 1],
        ["ior", 1, 2.5],
        ["thickness", 0, 0.5],
      ].every(
        ([key, min, max]) =>
          Number.isFinite(value.optics[key]) &&
          value.optics[key] >= min &&
          value.optics[key] <= max,
      ));
  for (const mode of SURFACE_MODES) {
    const value = stored?.drafts?.[mode];
    if (valid(value)) drafts[mode] = { ...drafts[mode], ...value, category };
  }
  return {
    mode: SURFACE_MODES.includes(stored?.mode) ? stored.mode : "ai",
    drafts,
  };
}

// 只有当前页的内容状态影响保存；其他创作方式的草稿不会锁住操作。
export function surfaceSaveReason({
  hasSource,
  mode,
  paintStatus,
  previewBusy,
  previewError,
  name,
  busy,
}) {
  if (busy) return i18n.t("surfaces.saving");
  if (
    mode === "draw" &&
    ["loading", "pending", "syncing"].includes(paintStatus)
  )
    return i18n.t("surfaces.syncingCanvas");
  if (mode === "draw" && paintStatus === "failed")
    return i18n.t("surfaces.canvasSyncFailedRetry");
  if (!hasSource)
    return mode === "ai"
      ? i18n.t("surfaces.generateAMaterialToSave")
      : i18n.t("surfaces.createOrChooseAMaterialTo");
  if (!name.trim()) return i18n.t("surfaces.enterAMaterialName");
  if (previewBusy) return i18n.t("surfaces.updatingPreview");
  if (previewError) return i18n.t("surfaces.previewFailedRetry");
  return "";
}
