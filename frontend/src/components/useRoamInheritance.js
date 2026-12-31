import { useEffect, useMemo, useRef, useState } from "react";
import { api } from "../api.js";
import { editAncestors, matchesSavedView } from "./panoramaReuse.js";
import { canReuseRoom } from "./roamRooms.js";

export function useRoamInheritance(
  parent,
  model,
  findRoom,
  records,
  historyLoaded,
) {
  const [lineage, setLineage] = useState(null);
  const [checked, setChecked] = useState(null);
  const cache = useRef(new WeakMap());
  useEffect(() => {
    if (!parent) return;
    const controller = new AbortController();
    editAncestors(parent, (id) =>
      api(`/jobs/${id}`, { signal: controller.signal }),
    )
      .then((ids) => {
        if (!controller.signal.aborted) setLineage({ parent, ids });
      })
      .catch(() => {
        if (!controller.signal.aborted)
          setLineage({ parent, ids: new Set([parent]) });
      });
    return () => controller.abort();
  }, [parent]);
  const ids = lineage && lineage.parent === parent ? lineage.ids : null;
  const candidates = useMemo(
    () =>
      records.filter(
        (r) =>
          ids?.has(r.context?.projectId) &&
          !r.archived &&
          r.status === "ready" &&
          r.context.framing === "panorama" &&
          r.image_url,
      ),
    [records, ids],
  );
  const key = JSON.stringify(candidates.map((r) => r.id));
  useEffect(() => {
    if (!model || !candidates.length) return;
    const controller = new AbortController();
    let results = cache.current.get(model);
    if (!results) cache.current.set(model, (results = new Map()));
    async function compare() {
      // Group historical styles by viewpoint. Drop rendered pixels after each view.
      const groups = new Map();
      for (const record of candidates) {
        if (results.has(record.id)) continue;
        const room = findRoom(record);
        if (!canReuseRoom(room, record)) continue;
        const key = JSON.stringify([room.id, record.context.rotation]);
        if (!groups.has(key)) groups.set(key, { room, versions: [] });
        groups.get(key).versions.push(record);
      }
      for (const { room, versions } of groups.values()) {
        const rendered = new Map();
        for (const record of versions) {
          await new Promise((resolve) => setTimeout(resolve, 0));
          controller.signal.throwIfAborted();
          try {
            const compatible = await matchesSavedView(
              model,
              room.id,
              record,
              controller.signal,
              rendered,
            );
            controller.signal.throwIfAborted();
            results.set(record.id, compatible);
          } catch (e) {
            if (controller.signal.aborted) throw e;
            // Leave unverifiable panoramas in the original history.
          }
        }
      }
      setChecked({ model, key, results });
    }
    compare().catch(() => {});
    return () => controller.abort();
  }, [model, findRoom, key]);
  const done = checked?.model === model && checked?.key === key;
  const inherited = useMemo(
    () =>
      done ? candidates.filter((record) => checked.results.get(record.id)) : [],
    [done, candidates, checked],
  );
  return {
    pending:
      !!parent && (!historyLoaded || !ids || (!!candidates.length && !done)),
    candidates,
    inherited,
  };
}
