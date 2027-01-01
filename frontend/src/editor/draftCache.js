import { responseError } from "../apiErrors.js";

// Browser records include an undo stack and have their own format version.
export const EDIT_DRAFT_VERSION = 2;

export function readEditDraft(storage, key) {
  const saved = JSON.parse(storage.getItem(key));
  if (saved != null && saved.version !== EDIT_DRAFT_VERSION)
    throw responseError({ error_code: "draftIncompatible" }, 409);
  return saved;
}

export function canRecoverOffline(error) {
  return error?.code === "offline" || error?.code === "timeout";
}
