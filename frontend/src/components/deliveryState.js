import { designFingerprint } from "../editor/objectIdentity.js";
import { restorableDraft, toDraft } from "../editor/geometry.js";
import { restoreDraft } from "../hooks/restoreDraft.js";

export const deliveryFingerprint = (value) =>
  JSON.stringify(designFingerprint(value));
export function deliveryState(local, remote, layout) {
  const original = toDraft(layout);
  // 损坏的草稿不能默认为没有修改，否则可能导出旧模型。
  if (
    (local != null && !restorableDraft(local.document)) ||
    (remote?.document != null && !restorableDraft(remote.document)) ||
    (local?.baseDocument != null && !restorableDraft(local.baseDocument))
  )
    return { unavailable: true };
  const choice = restoreDraft(local, remote, original);
  if (!restorableDraft(choice.document)) return { unavailable: true };
  return {
    ...choice,
    changed:
      deliveryFingerprint(choice.document) !== deliveryFingerprint(original),
  };
}
