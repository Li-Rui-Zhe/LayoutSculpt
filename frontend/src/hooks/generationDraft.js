import { browserDraftStore } from "./browserDraftStore.js";

const ordered = browserDraftStore("layoutsculpt-generation", { reuse: true });
function draftKey(mode, replacementId) {
  if (replacementId) return `replacement:${mode}:${replacementId}`;
  return mode === "roam" ? "roam" : "current";
}
export const readGenerationDraft = (mode, replacementId) =>
  ordered("readonly", (store) => store.get(draftKey(mode, replacementId)));
export const saveGenerationDraft = (value, mode, replacementId) =>
  ordered("readwrite", (store) => store.put(value, draftKey(mode, replacementId)));
export const clearGenerationDraft = (mode, replacementId) =>
  ordered("readwrite", (store) => store.delete(draftKey(mode, replacementId)));
