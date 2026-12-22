import { useEffect, useRef, useState } from "react";
import { api, terminal } from "../api.js";

async function recentEvents(id, signal) {
  const path = `/jobs/${id}/timeline`;
  const page = await api(`${path}?recent=true`, { signal });
  if (page.recent) return page.items;

  // Older servers ignore "recent" and return the first page.
  let items = page.items;
  let batch = items;
  while (batch.length === 100) {
    const cursor = batch.at(-1).id;
    batch = (await api(`${path}?after=${cursor}`, { signal })).items;
    if (!batch.length || batch.at(-1).id <= cursor) break;
    items = [...items, ...batch].slice(-100);
  }
  return items;
}

export function useJobActivity(job, merge, refresh) {
  const id = job?.id;
  const active = !!job && !terminal(job.status);
  const [timeline, setTimeline] = useState(null);
  const completedStream = useRef(null);

  useEffect(() => {
    if (!active && id && completedStream.current === id) return;
    completedStream.current = null;
    if (!id) return;
    const controller = new AbortController();
    const { signal } = controller;
    let stream;
    let fallback;

    async function subscribe() {
      const items = await recentEvents(id, signal).catch(() => []);
      if (signal.aborted) return;
      setTimeline({ id, items });
      if (!active) return;
      const cursor = items.at(-1)?.id ?? 0;
      stream = new EventSource(
        `/api/jobs/${id}/events?compact=true&after=${cursor}`,
      );
      stream.onmessage = (message) => {
        if (signal.aborted) return;
        let data;
        try {
          data = JSON.parse(message.data);
        } catch {
          refresh();
          return;
        }
        const events = data.items ?? [data];
        setTimeline((current) => {
          if (current?.id !== id) return current;
          const after = current.items.at(-1)?.id ?? 0;
          const newer = events.filter((event) => event.id > after);
          if (!newer.length) return current;
          return { id, items: [...current.items, ...newer].slice(-100) };
        });
        if (data.job?.id === id) {
          if (terminal(data.job.status)) completedStream.current = id;
          merge([data.job]);
        } else if (!data.items && !fallback) {
          // A legacy stream only carries individual events.
          fallback = setTimeout(() => {
            fallback = null;
            api(`/jobs/${id}`, { signal })
              .then((item) => {
                if (!signal.aborted) merge([item]);
              })
              .catch(() => {}); // The regular changes poll also recovers missed updates.
          }, 80);
        }
      };
    }
    subscribe();
    return () => {
      controller.abort();
      clearTimeout(fallback);
      stream?.close();
    };
  }, [id, active, merge, refresh]);

  return timeline?.id === id && id ? timeline.items : [];
}
