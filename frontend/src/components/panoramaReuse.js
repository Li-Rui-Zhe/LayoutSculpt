import { jobStageCode } from "../jobStages.js";

// Compare the same eye and seam. A local difference matters even when it covers
// only a small part of the panorama (for example, through an open doorway).
const width = 512,
  height = 256;
export function samePanoramaPixels(a, b, stride = width) {
  if (!a.length || a.length !== b.length) return false;
  const tiles = new Uint8Array(
    Math.ceil(stride / 8) * Math.ceil(a.length / 4 / stride / 8),
  );
  for (let i = 0; i < a.length; i += 4) {
    const delta = Math.max(
      Math.abs(a[i] - b[i]),
      Math.abs(a[i + 1] - b[i + 1]),
      Math.abs(a[i + 2] - b[i + 2]),
    );
    if (delta <= 6) continue;
    const pixel = i / 4;
    const tile =
      Math.floor(pixel / stride / 8) * Math.ceil(stride / 8) +
      Math.floor((pixel % stride) / 8);
    if (delta > 35 || ++tiles[tile] >= 4) return false;
  }
  return true;
}

function pixels(image) {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  ctx.drawImage(image, 0, 0, width, height);
  return ctx.getImageData(0, 0, width, height).data;
}

async function readPixels(blob) {
  const bitmap = await createImageBitmap(blob);
  try {
    if (bitmap.width !== bitmap.height * 2) return null;
    return pixels(bitmap);
  } finally {
    bitmap.close();
  }
}

export async function matchesSavedView(project, roomId, record, signal, rendered = new Map()) {
  const rotation = record.context.rotation;
  if (!record.has_guide || !record.view_url || !Number.isFinite(rotation)) return false;
  const reference = await fetch(record.view_url, { signal });
  if (!reference.ok) return false;
  const old = await readPixels(await reference.blob());
  signal.throwIfAborted();
  if (!old) return false;
  if (!rendered.has("view")) {
    rendered.set("view", pixels(project.referenceForComparison(roomId, rotation)));
  }
  if (!samePanoramaPixels(old, rendered.get("view"))) return false;
  const guide = await fetch(`/api/interior-images/${record.id}/guide.png`, { signal });
  if (!guide.ok) return false;
  const savedGuide = await readPixels(await guide.blob());
  signal.throwIfAborted();
  if (!savedGuide) return false;
  if (!rendered.has("guide")) {
    const blob = await project.captureGuide({ roomId, rotation });
    rendered.set("guide", await readPixels(blob));
  }
  signal.throwIfAborted();
  const current = rendered.get("guide");
  return !!current && samePanoramaPixels(savedGuide, current);
}

export async function editAncestors(parent, loadJob) {
  const ids = new Set();
  while (parent && !ids.has(parent)) {
    ids.add(parent);
    const job = await loadJob(parent);
    parent = job.operation === "edit" ? job.parent_id : null;
    if (
      !parent &&
      jobStageCode(job) === "sample_copy" &&
      job.result?.consistency?.source_kind === "authored_sample"
    )
      ids.add("sample");
  }
  return ids;
}
