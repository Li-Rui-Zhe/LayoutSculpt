function frame(source, width, height) {
  const scale = Math.min(1, 240 / Math.max(width, height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
  return ctx.getImageData(0, 0, canvas.width, canvas.height);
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
          : Error("视频无法解码或取帧，请使用浏览器支持的 MP4 或 WebM。"),
      );
    };
    const timer = setTimeout(failed, 15000);
    video.addEventListener(event, done, { once: true });
    video.addEventListener("error", failed, { once: true });
    signal.addEventListener("abort", failed, { once: true });
    change();
  });
}
export async function captureFrames(files, signal, onProgress) {
  const frames = [];
  const isVideo = (f) =>
    f.type.startsWith("video/") || /\.(mp4|mov|webm)$/i.test(f.name);
  if (files.some(isVideo)) {
    if (files.length !== 1) throw Error("请单独选择一段完整环拍视频。");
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
        throw Error("视频需要包含至少 1 秒的完整环拍，且带有有效时长。");
      for (let i = 0; i < 24; i++) {
        signal.throwIfAborted();
        await videoEvent(video, "seeked", signal, () => {
          video.currentTime = (video.duration * (i + 0.25)) / 24;
        });
        frames.push(frame(video, video.videoWidth, video.videoHeight));
        onProgress(i + 1, 24);
      }
    } finally {
      video.removeAttribute("src");
      video.load();
      URL.revokeObjectURL(url);
    }
  } else {
    if (files.length < 8 || files.length > 48)
      throw Error("请选择同一件家具的 8 至 48 张环拍照片。");
    const sorted = [...files].sort((a, b) =>
      a.name.localeCompare(b.name, undefined, { numeric: true }),
    );
    for (const file of sorted) {
      signal.throwIfAborted();
      let bitmap;
      try {
        bitmap = await createImageBitmap(file);
        frames.push(frame(bitmap, bitmap.width, bitmap.height));
      } catch {
        throw Error("无法读取照片，请使用 JPG、PNG 或 WebP。");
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
      reject(Error("环拍重建未完成，请重新选择素材。"));
    };
    worker.onmessage = ({ data }) => {
      if (data.progress != null) {
        onProgress(data.progress);
        return;
      }
      stop();
      if (data.error) reject(Error(data.error));
      else resolve(data.buffer);
    };
    worker.postMessage(
      { frames, options },
      frames.map((f) => f.data.buffer),
    );
  });
}
