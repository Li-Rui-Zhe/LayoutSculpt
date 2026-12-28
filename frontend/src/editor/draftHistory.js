import { readSnapshots } from "../hooks/historyStorage.js";
import { sameDraft } from "../hooks/mergeDraft.js";
export { saveHistory } from "../hooks/historyStorage.js";
import { restorableDraft } from "./geometry.js";

export function restoreHistory(local, present, base) {
  const empty = { past: [], present, future: [] };
  if (
    !local?.history ||
    !sameDraft(local.document, present) ||
    !sameDraft(local.generatedBase, base)
  )
    return empty;
  return readSnapshots(local.history, present,
    (doc) => restorableDraft(doc) && Array.isArray(doc.layout.lights));
}

export function undoSteps(history, steps = 1) {
  if (!history?.past.length || steps < 1 || steps > history.past.length)
    return history;
  const recent = history.past.slice(-steps);
  return {
    past: history.past.slice(0, -steps),
    present: recent[0],
    future: [...history.future, history.present, ...recent.slice(1).reverse()],
  };
}
