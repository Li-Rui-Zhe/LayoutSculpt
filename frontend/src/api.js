import statuses from "../../shared/job-statuses.json" with { type: "json" };
import { responseError } from "./apiErrors.js";
import { guardedFetch } from "./connectionGuard.js";

export async function api(path, options = {}) {
  const controller = new AbortController();
  const timer = setTimeout(
    () => controller.abort(),
    options.timeoutMs ?? (options.method === "POST" ? 90000 : 15000),
  );
  const cancel = () => controller.abort();
  options.signal?.addEventListener("abort", cancel, { once: true });
  if (options.signal?.aborted) controller.abort();
  try {
    const response = await guardedFetch(`/api${path}`, {
      ...options,
      signal: controller.signal,
    });
    if (!response.ok) {
      const body = await response.json().catch(() => ({}));
      throw responseError(body, response.status);
    }
    return await response.json();
  } catch (error) {
    if (controller.signal.aborted)
      throw responseError({ error_code: "timeout" });
    if (error instanceof TypeError)
      throw responseError({ error_code: "offline" });
    throw error;
  } finally {
    clearTimeout(timer);
    options.signal?.removeEventListener("abort", cancel);
  }
}
export const terminal = (status) => statuses.terminal.includes(status);
export const processing = (status) => statuses.processing.includes(status);
