import { localError } from "../../apiErrors.js";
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
      let result;
      try {
        result = action(tx);
      } catch (error) {
        // A synchronous put failure must also roll back the other store.
        tx.abort();
        reject(error);
        return;
      }
      tx.oncomplete = () => resolve(result?.result);
      tx.onabort = () =>
        reject(
          tx.error || localError("gaussian.localStorageOperationFailed"),
        );
      tx.onerror = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}
export async function listAssets() {
  const items = await transact(["items"], "readonly", (tx) =>
    tx.objectStore("items").getAll(),
  );
  return items.sort((a, b) => b.updated - a.updated);
}
export const getFile = (id) =>
  transact(["files"], "readonly", (tx) => tx.objectStore("files").get(id));

async function thumbnail(photo) {
  if (!photo) return null;
  let bitmap;
  try {
    bitmap = await createImageBitmap(photo);
    const scale = Math.min(1, 112 / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    canvas
      .getContext("2d")
      .drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL("image/webp", 0.8);
  } catch {
    // The model can still be saved when a reference cannot be decoded.
    return null;
  } finally {
    bitmap?.close();
  }
}

export async function saveAsset(item, buffer, capture = null) {
  const saved = { ...item, thumbnail: await thumbnail(capture?.photos?.[0]) };
  await transact(["items", "files"], "readwrite", (tx) => {
    tx.objectStore("files").put(
      capture ? { buffer, capture } : buffer,
      item.id,
    );
    tx.objectStore("items").put(saved);
  });
  return saved;
}
export const removeAsset = (id) =>
  transact(["items", "files"], "readwrite", (tx) => {
    tx.objectStore("items").delete(id);
    tx.objectStore("files").delete(id);
  });
