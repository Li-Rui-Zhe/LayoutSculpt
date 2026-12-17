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
  if (!Number.isFinite(rotation)) return false;
  const reference = await fetch(record.view_url, { signal });
  if (!reference.ok) return false;
  const old = await readPixels(await reference.blob());
  signal.throwIfAborted();
  if (!old) return false;
  // 历史文件没有模板版本。白模和区域图必须在同一种表示下同时匹配。
  let guidePixels;
  for (const templates of [true, "v4", "v3", "v2", false, "v1"]) {
    const matches = (shaded) => {
      const key = `view:${templates}:${shaded}`;
      if (!rendered.has(key)) {
        const view = project.referenceForComparison(roomId, rotation, templates, shaded);
        rendered.set(key, pixels(view));
      }
      return samePanoramaPixels(old, rendered.get(key));
    };
    // 上一版使用相同家具几何，但未叠加接触阴影。
    if (!matches(templates === true) && !(templates === true && matches(false))) continue;
    if (!guidePixels) {
      const guide = await fetch(`/api/interior-images/${record.id}/guide.png`, { signal });
      if (guide.status === 404) return !record.has_guide;
      if (!guide.ok) return false;
      guidePixels = await readPixels(await guide.blob());
      if (!guidePixels) return false;
      signal.throwIfAborted();
    }
    const key = `guide:${templates}`;
    if (!rendered.has(key)) {
      const blob = await project.captureGuide({ roomId, rotation, templates });
      rendered.set(key, await readPixels(blob));
    }
    signal.throwIfAborted();
    const current = rendered.get(key);
    if (current && samePanoramaPixels(guidePixels, current)) return true;
  }
  return false;
}

export async function editAncestors(parent, loadJob) {
  const ids = new Set();
  while (parent && !ids.has(parent)) {
    ids.add(parent);
    const job = await loadJob(parent);
    parent = job.edited_of;
    if (
      !parent &&
      job.stage === "示例副本已准备" &&
      job.result?.consistency?.source_kind === "authored_sample"
    )
      ids.add("sample");
  }
  return ids;
}
