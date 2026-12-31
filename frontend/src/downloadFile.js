import { guardedFetch } from "./connectionGuard.js";
import { localError, responseError } from "./apiErrors.js";

// 先确认服务端完成打包和传输，才把文件交给浏览器；不宣称已写入磁盘。
export async function downloadFile(path, filename, { signal = null } = {}) {
  const controller = new AbortController();
  const cancel = () => controller.abort();
  signal?.addEventListener("abort", cancel, { once: true });
  if (signal?.aborted) cancel();
  const timer = setTimeout(cancel, 120000);
  try {
    const response = await guardedFetch(path, { signal: controller.signal });
    if (!response.ok) {
      const body = await response.json().catch(() => ({}));
      throw responseError(body, response.status);
    }
    const blob = await response.blob();
    if (controller.signal.aborted)
      throw localError("utility.downloadCanceledDesignRetained");
    if (!blob.size)
      throw localError("utility.emptyExportPackagePrepareAgain");
    const url = URL.createObjectURL(blob);
    try {
      const link = document.createElement("a");
      link.href = url;
      link.download = filename;
      document.body.appendChild(link);
      link.click();
      link.remove();
    } finally {
      setTimeout(() => URL.revokeObjectURL(url), 60000);
    }
  } catch (error) {
    if (controller.signal.aborted)
      throw localError("utility.downloadTimedOutOrWasCanceled");
    if (error instanceof TypeError)
      throw localError("utility.downloadInterruptedYourDesignIsSafe");
    throw error;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", cancel);
  }
}
