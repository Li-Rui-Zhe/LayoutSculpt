import { localizedLabels } from "../i18n/index.js";
export const labels = localizedLabels({
  queued: "diy.queued",
  running: "diy.aiDesigning",
  ready: "diy.ready",
  failed: "surfaces.generationFailed",
  cancelled: "surfaces.canceled",
});
export const json = (body) => ({
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify(body),
});
