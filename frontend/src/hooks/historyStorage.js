// Keep only the contiguous, usable steps closest to the current document.
export function readSnapshots(history, present, valid) {
  const read = (stack) => {
    if (!Array.isArray(stack) || stack.length > 8) return [];
    let i = stack.length;
    try {
      while (i && valid(stack[i - 1])) i--;
    } catch {
      // A malformed older step must not discard newer work.
    }
    return stack.slice(i);
  };
  return { past: read(history?.past), present, future: read(history?.future) };
}

// A different tab can take ownership of the cached draft during a save.
export function acknowledgeDraft(storage, key, editorId, updates) {
  const saved = JSON.parse(storage.getItem(key));
  if (saved?.editorId !== editorId) return;
  storage.setItem(key, JSON.stringify({ ...saved, ...updates }));
}

export function saveHistory(storage, key, record, history) {
  // Never sacrifice the active draft to keep undo snapshots.
  for (const count of [8, 1]) {
    try {
      const snapshots = {
        past: history.past.slice(-count),
        future: history.future.slice(-count),
      };
      storage.setItem(key, JSON.stringify({ ...record, history: snapshots }));
      return;
    } catch {
      /* Retry with fewer snapshots when browser storage is full. */
    }
  }
  storage.setItem(key, JSON.stringify(record));
}
