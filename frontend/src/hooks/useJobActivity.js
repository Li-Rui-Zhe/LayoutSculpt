import { useEffect, useEffectEvent, useState } from "react";
import { api, terminal } from "../api.js";

export function useJobActivity(job, merge, refresh) {
  const id = job?.id;
  const [timeline, setTimeline] = useState(null);

  // 只在切换任务时读取历史。同一任务继续生成时，从已有事件之后订阅。
  useEffect(() => {
    setTimeline(null);
    if (!id) return;
    const controller = new AbortController();
    const { signal } = controller;
    api(`/jobs/${id}/timeline?recent=true`, { signal })
      .then(({ items }) => {
        if (!signal.aborted)
          setTimeline({ id, items, status: items.at(-1)?.status });
      })
      .catch(() => {
        if (!signal.aborted) setTimeline({ id, items: [] });
      });
    return () => controller.abort();
  }, [id]);

  const selected = id && timeline?.id === id;
  // 列表轮询可能比 SSE 先收到完成状态。等最后一批事件到达后再关流。
  const live =
    !!selected &&
    (!terminal(job.status) ||
      (!!timeline.status && !terminal(timeline.status)));
  const lastEventId = useEffectEvent(() => timeline.items.at(-1)?.id ?? 0);
  useEffect(() => {
    if (!live) return;
    const stream = new EventSource(
      `/api/jobs/${id}/events?compact=true&after=${lastEventId()}`,
    );
    stream.onmessage = (message) => {
      let data;
      try {
        data = JSON.parse(message.data);
      } catch {
        refresh();
        return;
      }
      if (!Array.isArray(data?.items) || (data.job && data.job.id !== id))
        return;
      setTimeline((current) => {
        if (current?.id !== id) return current;
        const after = current.items.at(-1)?.id ?? 0;
        const newer = data.items.filter((event) => event.id > after);
        const status =
          data.job?.status ?? newer.at(-1)?.status ?? current.status;
        if (!newer.length && status === current.status) return current;
        return { id, status, items: [...current.items, ...newer].slice(-100) };
      });
      if (data.job) merge([data.job]);
    };
    return () => {
      stream.onmessage = null;
      stream.close();
    };
  }, [id, live, merge, refresh]);

  return selected ? timeline.items : [];
}
