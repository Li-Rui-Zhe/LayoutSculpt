import { limitText } from "../text.js";
import { localizedLabels } from "../i18n/index.js";
import { browserDraftStore } from "./browserDraftStore.js";
// 独立保存取景草稿，不与户型、家具的草稿互相覆盖。
export const interiorExteriors = localizedLabels({
  auto: "renders.auto",
  trees: "renders.trees",
  city: "renders.cityStreet",
  mountains: "renders.mountains",
  water: "renders.water",
  custom: "renders.custom",
});
export const exteriorDescriptionLimit = 160;

export function validInteriorDraft(value) {
  const ref = value?.reference;
  if (
    !ref ||
    typeof ref.image !== "string" ||
    !(
      /^(data:image\/jpeg;base64,)/.test(ref.image) ||
      /^\/api\/interior-images\/[a-f0-9]{32}\/view\.jpg$/.test(ref.image)
    )
  )
    return null;
  if (ref.image.length > 6_000_000) return null;
  return {
    reference: ref,
    prompt: typeof value.prompt === "string" ? limitText(value.prompt, 1200) : "",
    exterior: Object.hasOwn(interiorExteriors, value.exterior)
      ? value.exterior
      : "auto",
    exteriorDescription:
      typeof value.exteriorDescription === "string"
        ? limitText(value.exteriorDescription, exteriorDescriptionLimit)
        : "",
    submissionId: /^[a-f0-9]{32}$/.test(value.submissionId || "")
      ? value.submissionId
      : null,
  };
}

const transact = browserDraftStore("layoutsculpt-interior");
export const readInteriorDraft = async () =>
  validInteriorDraft(await transact("readonly", (s) => s.get("current")));
export const writeInteriorDraft = (value) =>
  transact("readwrite", (s) =>
    value?.reference ? s.put(value, "current") : s.delete("current"),
  );
