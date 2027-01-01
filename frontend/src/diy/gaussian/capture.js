import { localError, responseError } from "../../apiErrors.js";
import { guardedFetch } from "../../connectionGuard.js";
import { maxSplats } from "./asset.js";

export async function reconstructPhoto(photo, signal, progressId) {
  if (!photo.size || photo.size > 20 * 1024 * 1024)
    throw localError("gaussian.chooseAFurniturePhotoUpTo");
  const form = new FormData();
  form.append("photo", photo);
  if (progressId) form.append("progress_id", progressId);
  let response;
  try {
    response = await guardedFetch("/api/diy/gaussian/single", {
      method: "POST",
      body: form,
      signal: AbortSignal.any([signal, AbortSignal.timeout(510000)]),
    });
  } catch (error) {
    if (signal.aborted && progressId) {
      guardedFetch(`/api/diy/gaussian/single/cancel/${progressId}`, {
        method: "POST",
        keepalive: true,
        signal: AbortSignal.timeout(5000),
      }).catch(() => {});
    }
    throw error;
  }
  if (!response.ok) {
    const body = await response.json().catch(() => ({}));
    if (!body?.detail && !body?.error_code && !body?.issues)
      throw localError("gaussian.singlePhotoGenerationFailedRetry");
    throw responseError(body, response.status);
  }
  const data = await response.arrayBuffer();
  const count = Number(response.headers.get("X-Splat-Count"));
  const offset = count * 32;
  if (
    !Number.isSafeInteger(count) ||
    count < 1 ||
    count > maxSplats ||
    offset >= data.byteLength ||
    (data.byteLength - offset) % 12
  )
    throw localError("gaussian.incompleteModelDataRegenerate");
  const faces = new Uint32Array(data.slice(offset));
  if (faces.some((index) => index >= count))
    throw localError("gaussian.invalidFurnitureMeshRegenerate");
  return {
    buffer: data.slice(0, offset),
    capture: { kind: "single", photos: [photo], faces },
  };
}

// Downsampling can merge a narrow background margin into the silhouette.
// Verify every pixel of the original perimeter before restoring that margin.
function uniformBorder(source, width, height) {
  if (Math.max(width, height) > 16384) return null;
  const strip = document.createElement("canvas");
  strip.width = Math.max(width, height);
  strip.height = 1;
  const ctx = strip.getContext("2d", { willReadFrequently: true });
  const low = [255, 255, 255],
    high = [0, 0, 0];
  let transparent;
  function read(x, y, length, vertical) {
    ctx.save();
    ctx.clearRect(0, 0, length, 1);
    if (vertical) ctx.transform(0, 1, 1, 0, 0, 0);
    const w = vertical ? 1 : length,
      h = vertical ? length : 1;
    ctx.drawImage(source, x, y, w, h, 0, 0, w, h);
    ctx.restore();
    const { data } = ctx.getImageData(0, 0, length, 1);
    for (let i = 0; i < data.length; i += 4) {
      const alpha = data[i + 3];
      if (alpha > 0 && alpha < 255) return false;
      transparent ??= alpha === 0;
      if (transparent !== (alpha === 0)) return false;
      if (transparent) continue;
      for (let c = 0; c < 3; c++) {
        low[c] = Math.min(low[c], data[i + c]);
        high[c] = Math.max(high[c], data[i + c]);
        if (high[c] - low[c] > 30) return false;
      }
    }
    return true;
  }
  if (
    !read(0, 0, width, false) ||
    !read(0, height - 1, width, false) ||
    !read(0, 0, height, true) ||
    !read(width - 1, 0, height, true)
  )
    return null;
  return transparent ? "transparent" : `rgb(${high.join(",")})`;
}

function drawFrame(source, width, height, limit, border) {
  const scale = Math.min(1, limit / Math.max(width, height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
  if (border && Math.min(canvas.width, canvas.height) > 2) {
    const { width: w, height: h } = canvas;
    ctx.fillStyle = border;
    for (const rect of [
      [0, 0, w, 1],
      [0, h - 1, w, 1],
      [0, 0, 1, h],
      [w - 1, 0, 1, h],
    ]) {
      if (border === "transparent") ctx.clearRect(...rect);
      else ctx.fillRect(...rect);
    }
  }
  return canvas;
}
async function frame(
  source,
  width,
  height,
  details,
  inputType,
  limit,
  savedBorder,
) {
  // JPEG/WebP compression can turn a narrow background margin into foreground.
  // Reuse the perimeter verified on the original, including a failed check (null).
  const longest = Math.max(width, height);
  let border = savedBorder;
  if (border === undefined)
    border = longest > limit ? uniformBorder(source, width, height) : null;
  if (details) {
    details.borders?.push(border);
    if (longest <= 320) details.highResolution = false;
    const large = drawFrame(
      source,
      width,
      height,
      1280,
      longest > 1280 ? border : null,
    );
    const blob = await new Promise((resolve) =>
      large.toBlob(
        resolve,
        inputType === "image/jpeg" ? "image/jpeg" : "image/webp",
        0.97,
      ),
    );
    if (!blob) throw localError("gaussian.cannotSaveOrbitFramesSelectThe");
    const ext =
      blob.type === "image/jpeg"
        ? "jpg"
        : blob.type === "image/png"
          ? "png"
          : "webp";
    details.photos.push(
      new File(
        [blob],
        "view-" + String(details.photos.length).padStart(3, "0") + "." + ext,
        { type: blob.type },
      ),
    );
  }
  const canvas = drawFrame(source, width, height, limit, border);
  return canvas
    .getContext("2d")
    .getImageData(0, 0, canvas.width, canvas.height);
}
function videoEvent(video, event, signal, change) {
  return new Promise((resolve, reject) => {
    const clean = () => {
      clearTimeout(timer);
      video.removeEventListener(event, done);
      video.removeEventListener("error", failed);
      signal.removeEventListener("abort", failed);
    };
    const done = () => {
      clean();
      resolve();
    };
    const failed = () => {
      clean();
      reject(
        signal.aborted
          ? signal.reason
          : localError("gaussian.cannotDecodeVideoOrExtractFrames"),
      );
    };
    const timer = setTimeout(failed, 15000);
    video.addEventListener(event, done, { once: true });
    video.addEventListener("error", failed, { once: true });
    signal.addEventListener("abort", failed, { once: true });
    change();
  });
}
// The reconstruction uses frame order as camera order. Keep the same numeric
// filename order on every UI locale, including for non-Latin file names.
const frameNames = new Intl.Collator("en", { numeric: true });
export function orderedPhotos(files) {
  return [...files].sort((a, b) => {
    const order = frameNames.compare(a.name, b.name);
    if (order || a.name === b.name) return order;
    return a.name < b.name ? -1 : 1;
  });
}

export async function captureFrames(
  files,
  signal,
  onProgress,
  details = null,
  limit = 240,
  savedBorders = null,
) {
  const frames = [];
  const isVideo = (f) =>
    f.type.startsWith("video/") || /\.(mp4|mov|webm)$/i.test(f.name);
  if (files.some(isVideo)) {
    if (files.length !== 1)
      throw localError("gaussian.selectOneCompleteOrbitVideo");
    const url = URL.createObjectURL(files[0]),
      video = document.createElement("video");
    video.muted = true;
    video.playsInline = true;
    video.preload = "auto";
    try {
      await videoEvent(video, "loadeddata", signal, () => {
        video.src = url;
      });
      if (!Number.isFinite(video.duration) || video.duration < 1)
        throw localError("gaussian.theVideoMustHaveAValid");
      for (let i = 0; i < 24; i++) {
        signal.throwIfAborted();
        await videoEvent(video, "seeked", signal, () => {
          video.currentTime = (video.duration * (i + 0.25)) / 24;
        });
        frames.push(
          await frame(
            video,
            video.videoWidth,
            video.videoHeight,
            details,
            "image/jpeg",
            limit,
          ),
        );
        onProgress(i + 1, 24);
      }
    } finally {
      video.removeAttribute("src");
      video.load();
      URL.revokeObjectURL(url);
    }
  } else {
    if (files.length < 8 || files.length > 48)
      throw localError("gaussian.choose8To48OrbitPhotos");
    for (const file of orderedPhotos(files)) {
      signal.throwIfAborted();
      let bitmap;
      try {
        bitmap = await createImageBitmap(file);
        frames.push(
          await frame(
            bitmap,
            bitmap.width,
            bitmap.height,
            details,
            file.type,
            limit,
            savedBorders?.[frames.length],
          ),
        );
      } catch {
        throw localError("gaussian.cannotReadPhotoUseJpgPng");
      } finally {
        bitmap?.close();
      }
      onProgress(frames.length, files.length);
    }
  }
  return frames;
}
export function buildCapture(frames, options, signal, onProgress) {
  signal.throwIfAborted();
  return new Promise((resolve, reject) => {
    const worker = new Worker(
      new URL("./reconstruct.worker.js", import.meta.url),
      { type: "module" },
    );
    const stop = () => {
      worker.terminate();
      signal.removeEventListener("abort", cancel);
    };
    const cancel = () => {
      stop();
      reject(signal.reason);
    };
    signal.addEventListener("abort", cancel, { once: true });
    worker.onerror = () => {
      stop();
      reject(
        localError("gaussian.orbitReconstructionFailedSelectTheSource"),
      );
    };
    worker.onmessage = ({ data }) => {
      if (data.progress != null) {
        onProgress(data.progress);
        return;
      }
      stop();
      if (data.errorCode) reject(localError("gaussian." + data.errorCode));
      else resolve(data.buffer);
    };
    worker.postMessage(
      { frames, options },
      frames.map((f) => f.data.buffer),
    );
  });
}

export async function reconstructCapture(
  files,
  options,
  signal,
  onStatus,
  previous = null,
  strategy = "default",
) {
  // The same normalized frames are used for review, local camera caching and saved versions.
  const photos = previous?.photos || [];
  const detail = { photos, borders: [], highResolution: true };
  const frames = await captureFrames(
    previous ? photos : files,
    signal,
    (n, total) =>
      onStatus({ key: "gaussian.readingView", values: { current: n, total } }),
    previous ? null : detail,
    strategy === "default" ? 240 : 420,
    previous?.borders,
  );
  signal.throwIfAborted();
  const highResolution = previous?.highResolution ?? detail.highResolution;
  const capture = {
    photos,
    borders: previous?.borders ?? detail.borders,
    options,
    highResolution,
    registered: 0,
    alignmentFailed: previous?.alignmentFailed ?? false,
  };
  if (
    options.clockwise == null &&
    options.elevation == null &&
    highResolution &&
    !capture.alignmentFailed
  ) {
    try {
      const runtime = await fetch("/api/diy/gaussian/runtime", {
        signal: AbortSignal.any([signal, AbortSignal.timeout(3000)]),
      });
      if (runtime.ok && (await runtime.json()).available) {
        const form = new FormData();
        photos.forEach((photo) => form.append("frames", photo));
        form.append("strategy", strategy);
        onStatus({ key: "gaussian.aligningViewsAndReconstructingADetailed" });
        const response = await guardedFetch("/api/diy/gaussian/reconstruct", {
          method: "POST",
          body: form,
          signal: AbortSignal.any([signal, AbortSignal.timeout(510000)]),
        });
        if (response.status === 422) capture.alignmentFailed = true;
        if (
          response.ok &&
          response.headers
            .get("Content-Type")
            ?.includes("application/octet-stream")
        ) {
          const buffer = await response.arrayBuffer(),
            views = Number(response.headers.get("X-Registered-Views"));
          if (
            buffer.byteLength &&
            buffer.byteLength % 32 === 0 &&
            views >= 8 &&
            views <= photos.length
          )
            return {
              buffer,
              views,
              source: "colmapOrbitReconstruction",
              capture: { ...capture, registered: views },
            };
        }
      }
    } catch {
      signal.throwIfAborted();
    }
  }
  if (previous?.registered > 0)
    throw localError("gaussian.colmapRefinementFailedRetryLaterYou");
  const buffer = await buildCapture(
    frames,
    { ...options, strategy },
    signal,
    (n) =>
      onStatus({
        key: "gaussian.reconstructingSilhouette",
        values: { percent: n },
      }),
  );
  return {
    buffer,
    views: frames.length,
    source: "orbitSilhouetteReconstruction",
    capture,
  };
}

export function reviewEvidence(asset, capture, feedback) {
  const size = asset.max.map((v, i) => v - asset.min[i]);
  const ceiling = asset.min[1] + size[1] * 0.25;
  const floats = new Float32Array(asset.buffer);
  let lower = 0;
  for (let i = 0; i < asset.count; i++)
    if (floats[i * 8 + 1] < ceiling) lower++;
  return {
    feedback,
    views: capture.photos.length,
    registered: capture.registered,
    points: asset.count,
    lower_surface_fraction: lower / asset.count,
    dimensions: size.map((v) => v / Math.max(...size, 1e-12)),
  };
}
