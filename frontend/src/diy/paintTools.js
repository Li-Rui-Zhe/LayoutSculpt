import { i18n } from "../i18n/index.js";
export const PAINT_SIZE = 1024;

export function canvasPoint(rect, clientX, clientY) {
  return {
    x: Math.max(
      0,
      Math.min(PAINT_SIZE, ((clientX - rect.left) / rect.width) * PAINT_SIZE),
    ),
    y: Math.max(
      0,
      Math.min(PAINT_SIZE, ((clientY - rect.top) / rect.height) * PAINT_SIZE),
    ),
  };
}

export function paintMark(
  context,
  from,
  to,
  { tool, color, width, opacity, wrap = true },
) {
  context.save();
  context.globalCompositeOperation =
    tool === "eraser" ? "destination-out" : "source-over";
  context.strokeStyle = color;
  context.fillStyle = color;
  context.lineWidth = width;
  context.lineCap = "round";
  context.lineJoin = "round";
  context.globalAlpha = tool === "eraser" ? 1 : opacity;
  // Only repeat a mark where its stroke can actually cross the tile edge.
  const margin = (tool === "rect" ? width : width / 2) + 1;
  function offsets(a, b) {
    const result = [0];
    if (wrap && Math.min(a, b) <= margin) result.push(PAINT_SIZE);
    if (wrap && Math.max(a, b) >= PAINT_SIZE - margin) result.push(-PAINT_SIZE);
    return result;
  }
  const ys = offsets(from.y, to.y);
  for (const x of offsets(from.x, to.x))
    for (const y of ys) {
      context.save();
      context.translate(x, y);
      context.beginPath();
      if (tool === "rect")
        context.rect(from.x, from.y, to.x - from.x, to.y - from.y);
      else if (tool === "ellipse")
        context.ellipse(
          (from.x + to.x) / 2,
          (from.y + to.y) / 2,
          Math.max(0.01, Math.abs(to.x - from.x) / 2),
          Math.max(0.01, Math.abs(to.y - from.y) / 2),
          0,
          0,
          Math.PI * 2,
        );
      else {
        context.moveTo(from.x, from.y);
        context.lineTo(to.x + 0.01, to.y + 0.01);
      }
      context.stroke();
      context.restore();
    }
  context.restore();
}

function database() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open("surface-artwork", 1);
    let settled = false;
    const fail = (error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(error);
    };
    const timer = setTimeout(
      () => fail(Error(i18n.t("surfaces.draftLoadingTimedOutCloseOther"))),
      5000,
    );
    request.onupgradeneeded = () => request.result.createObjectStore("drafts");
    request.onsuccess = () => {
      if (settled) {
        request.result.close();
        return;
      }
      settled = true;
      clearTimeout(timer);
      request.result.onversionchange = () => request.result.close();
      resolve(request.result);
    };
    request.onblocked = () =>
      fail(Error(i18n.t("surfaces.anotherTabIsUsingThisDrawing")));
    request.onerror = () =>
      fail(request.error || Error(i18n.t("surfaces.unableToReadDrawingDraft")));
  });
}
const pendingWrites = new Map();

export async function readArtwork(category) {
  // A quick category switch can reopen a draft while its PNGs are encoding.
  await pendingWrites.get(category)?.catch(() => {});
  const db = await database();
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction("drafts");
      const request = tx.objectStore("drafts").get(category);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
      tx.onabort = () =>
        reject(
          tx.error || Error(i18n.t("surfaces.drawingDraftLoadingInterrupted")),
        );
    });
  } finally {
    db.close();
  }
}
export function writeArtwork(category, value) {
  const previous = pendingWrites.get(category);
  // 编码失败也要等前一笔写完，否则下一笔会越过它，被迟到的旧稿覆盖。
  const write = Promise.allSettled([value, previous]).then(
    ([record]) => {
      if (record.status === "rejected") throw record.reason;
      return storeArtwork(category, record.value);
    },
  );
  pendingWrites.set(category, write);
  const clear = () => {
    if (pendingWrites.get(category) === write) pendingWrites.delete(category);
  };
  write.then(clear, clear);
  return write;
}

async function storeArtwork(category, value) {
  const db = await database();
  try {
    await new Promise((resolve, reject) => {
      const tx = db.transaction("drafts", "readwrite");
      tx.objectStore("drafts").put(value, category);
      tx.oncomplete = resolve;
      tx.onerror = () => reject(tx.error);
      tx.onabort = () =>
        reject(
          tx.error || Error(i18n.t("surfaces.drawingDraftSavingInterrupted")),
        );
    });
  } finally {
    db.close();
  }
}
