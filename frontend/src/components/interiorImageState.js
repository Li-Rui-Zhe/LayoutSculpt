import { displayBrief } from "./roamRooms.js";
import { searchKey } from "../text.js";
import { i18n } from "../i18n/index.js";
import { api } from "../api.js";
export function elapsedLabel(created, now = Date.now()) {
  const seconds = Math.max(0, Math.floor((now - Date.parse(created)) / 1000));
  if (!Number.isFinite(seconds)) return i18n.t("renders.processing");
  return seconds < 60
    ? i18n.t("renders.waitingS", { seconds })
    : i18n.t("renders.waitingMinS", {
        minutes: Math.floor(seconds / 60),
        seconds: seconds % 60,
      });
}
// 首次读取失败也重试；连续三次重试失败后保留手动恢复入口。
export function pollInteriorHistory({
  signal,
  load = (revision) => {
    const query = revision ? "?since=" + encodeURIComponent(revision) : "";
    return api("/interior-images" + query, { signal, cache: "no-store" });
  },
  onData,
  onError,
  schedule = setTimeout,
  unschedule = clearTimeout,
}) {
  let stopped = false,
    timer,
    revision,
    interval,
    failures = 0;
  async function poll() {
    try {
      const value = await load(revision);
      if (stopped) return;
      failures = 0;
      if (!value.unchanged) {
        onData(value);
        const active = value.items.some((item) =>
          ["queued", "generating"].includes(item.status),
        );
        if (!active) return;
        revision = value.revision;
        interval = value.queue_pause ? 10000 : 2000;
      }
      timer = schedule(poll, interval);
    } catch (error) {
      if (stopped) return;
      revision = undefined;
      failures++;
      onError(error, failures <= 3);
      if (failures <= 3) timer = schedule(poll, 1000 * 2 ** failures);
    }
  }
  void poll();
  return () => {
    stopped = true;
    unschedule(timer);
  };
}
export function imageBrief(item) {
  return displayBrief({ stylePreset: item.context?.stylePreset, prompt: item.prompt }, i18n.t);
}

export function filterInteriorImages(
  items,
  { query = "", project = "", archived = false } = {},
) {
  const term = searchKey(query);
  return items.filter(
    (item) =>
      !!item.archived === archived &&
      (!project || (item.context?.projectId || "unlinked") === project) &&
      (!term ||
        searchKey(
          [imageBrief(item), item.prompt, item.context?.title, item.context?.roomName].join(" "),
        ).includes(term)),
  );
}
