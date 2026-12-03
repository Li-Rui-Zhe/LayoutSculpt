// Keep the shelf lightweight. Metadata and the corresponding binary commit together.
async function database() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open("layoutsculpt-gaussian-furniture", 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore("items", { keyPath: "id" });
      request.result.createObjectStore("files");
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}
async function transact(stores, mode, action) {
  const db = await database();
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(stores, mode);
      const result = action(tx);
      tx.oncomplete = () => resolve(result?.result);
      tx.onabort = () => reject(tx.error || Error("本机存储操作未完成。"));
      tx.onerror = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}
export const listAssets = () =>
  transact(["items"], "readonly", (tx) => tx.objectStore("items").getAll());
export const getFile = (id) =>
  transact(["files"], "readonly", (tx) => tx.objectStore("files").get(id));
export const saveAsset = (item, buffer, capture = null) =>
  transact(["items", "files"], "readwrite", (tx) => {
    tx.objectStore("items").put(item);
    tx.objectStore("files").put(
      capture ? { buffer, capture } : buffer,
      item.id,
    );
  });
export const removeAsset = (id) =>
  transact(["items", "files"], "readwrite", (tx) => {
    tx.objectStore("items").delete(id);
    tx.objectStore("files").delete(id);
  });
