import { normalizeDesign } from "./objectIdentity.js";
import { i18n } from "../i18n/index.js";
// 名称、说明及编辑器元数据不改变可见几何；仍随草稿保存和正式导出。
// 只消除浮点尾差（米制数据保留 9 位小数），不修改保存数据或吞掉毫米级编辑。
export const previewNumber = (value) =>
  typeof value === "number" && Number.isFinite(value)
    ? Number(value.toFixed(9))
    : value;

const previewIgnored = new Set([
  "edit_id",
  "edit_locked",
  "edit_group",
  "parent_furniture_id",
  "parent_wall_id",
  "name",
  "auto_name",
  "title",
  "confidence",
  "scale_note",
  "dimension_basis",
  "size_reference",
  "warnings",
  "notes",
]);
const previewPolicy = {
  ignore: (key) => previewIgnored.has(key),
  number: previewNumber,
};

export function previewKey(value) {
  return JSON.stringify(normalizeDesign(value, previewPolicy));
}

export function previewFeedback(phase, hasContent, fallback = false) {
  if (phase === "error") return { label: i18n.t("live.syncFailed") };
  if (phase === "ready") return { label: i18n.t("live.synced") };
  return hasContent
    ? {
        label: fallback
          ? i18n.t("live.savedVersionVisibleSyncingEdits")
          : i18n.t("live.updatingDetails"),
      }
    : { label: i18n.t("live.loading") };
}
