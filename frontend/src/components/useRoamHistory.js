import { useCallback, useEffect, useMemo, useState } from "react";
import { pollInteriorHistory } from "./interiorImageState.js";
import { useRoamInheritance } from "./useRoamInheritance.js";
import {
  homeStyles,
  groupPanoramas,
  matchRoomStyles,
  roomLookup,
} from "./roamRooms.js";

function roamBrief({ stylePreset, prompt, exterior, exteriorDescription } = {}) {
  const preset = Object.hasOwn(homeStyles, stylePreset) ? stylePreset : undefined;
  return {
    stylePreset: preset,
    prompt: preset ? homeStyles[preset] : (prompt ?? ""),
    exterior: exterior || "auto",
    exteriorDescription: exteriorDescription ?? "",
  };
}

const defaultBrief = roamBrief({ stylePreset: "woodCream" });

function savedBrief(record) {
  return roamBrief({ ...record.context, prompt: record.prompt });
}

export function useRoamHistory({
  projectId,
  parent,
  model,
  rooms,
  initialBrief,
}) {
  const [records, setRecords] = useState([]);
  const [queuePause, setQueuePause] = useState("");
  const [historyLoaded, setHistoryLoaded] = useState(false);
  const [historyError, setHistoryError] = useState(false);
  const [revision, setRevision] = useState(0);
  const [selection, setSelection] = useState(
    () => initialBrief && roamBrief(initialBrief),
  );
  const brief = selection ?? defaultBrief;
  const findRoom = useMemo(() => roomLookup(rooms), [rooms]);
  const { candidates, inherited, pending } = useRoamInheritance(
    parent,
    model,
    findRoom,
    records,
    historyLoaded,
  );

  const refresh = useCallback(() => setRevision((n) => n + 1), []);

  useEffect(() => {
    const controller = new AbortController();
    const stop = pollInteriorHistory({
      signal: controller.signal,
      onData: (value) => {
        setRecords(value.items);
        setQueuePause(value.queue_pause && { code: value.queue_pause_code, message: value.queue_pause });
        setHistoryLoaded(true);
        setHistoryError(false);
      },
      onError: () => setHistoryError(true),
    });
    return () => {
      stop();
      controller.abort();
    };
  }, [projectId, revision]);

  useEffect(() => {
    // 空闲时轮询会结束，切回标签页或恢复联网时重新同步其他页面提交的任务。
    window.addEventListener("focus", refresh);
    window.addEventListener("online", refresh);
    return () => {
      window.removeEventListener("focus", refresh);
      window.removeEventListener("online", refresh);
    };
  }, [refresh]);

  const index = useMemo(
    () =>
      groupPanoramas(
        rooms,
        findRoom,
        records,
        projectId,
        inherited,
        candidates,
      ),
    [rooms, findRoom, records, projectId, inherited, candidates],
  );
  const prior =
    index.versions.find((item) => item.context.projectId === projectId) ??
    candidates[0];
  useEffect(() => {
    if (prior) setSelection((current) => current ?? savedBrief(prior));
  }, [prior]);

  const roomStates = useMemo(
    () => matchRoomStyles(index, brief),
    [index, brief],
  );
  function trackSubmission(items) {
    const ids = new Set(items.map(({ id }) => id));
    setRecords((previous) => [
      ...items,
      ...previous.filter(({ id }) => !ids.has(id)),
    ]);
    refresh();
  }

  return {
    brief,
    updateBrief: (patch) =>
      setSelection((current) => ({ ...defaultBrief, ...current, ...patch })),
    restoreBrief: (record) => setSelection(savedBrief(record)),
    findRoom,
    roomStates,
    versions: index.versions,
    queuePause,
    historyLoaded,
    historyError,
    refresh,
    trackSubmission,
    checkingHistory: pending,
    running: records.find((item) => item.status === "generating"),
    otherQueued: records.some(
      (item) => item.status === "queued" && item.context?.projectId !== projectId,
    ),
  };
}
