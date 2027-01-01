import { i18n } from "../i18n/index.js";

function open(name) {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(name, 1);
    request.onupgradeneeded = () => request.result.createObjectStore("drafts");
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
    request.onblocked = () => {
      // 已告知调用方失败。旧页面释放连接后不能再执行这次写入。
      request.onsuccess = () => request.result.close();
      reject(new Error(i18n.t("renders.closeOtherOlderWorkspaceTabsAnd")));
    };
  });
}

async function transaction(db, mode, action, reuse) {
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction("drafts", mode);
      const request = action(tx.objectStore("drafts"));
      if (mode === "readwrite") tx.commit?.();
      tx.oncomplete = () => resolve(request.result);
      tx.onerror = tx.onabort = () =>
        reject(tx.error || new Error(i18n.t("renders.draftSaveInterrupted")));
    });
  } finally {
    if (!reuse) db.close();
  }
}

// 每个数据库独立排队。单次读写失败后，后续操作仍能继续。
export function browserDraftStore(name, { reuse = false } = {}) {
  // A form may unmount immediately before navigation. Reuse its read connection
  // so the final write can start without waiting for a new IndexedDB open event.
  let connection;
  async function run(mode, action) {
    if (connection) return transaction(connection, mode, action, true);
    const db = await open(name);
    if (reuse) {
      connection = db;
      db.onclose = db.onversionchange = () => {
        if (connection === db) connection = undefined;
        db.close();
      };
    }
    return transaction(db, mode, action, reuse);
  }
  let queue = Promise.resolve();
  return (mode, action) => {
    const result = queue.then(() => run(mode, action));
    queue = result.catch(() => {});
    return result;
  };
}
