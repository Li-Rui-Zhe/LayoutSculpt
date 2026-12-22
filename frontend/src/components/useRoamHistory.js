import { useEffect, useMemo, useState } from "react";
import { api } from "../api.js";
import { pollInteriorHistory } from "./interiorImageState.js";
import { useRoamInheritance } from "./useRoamInheritance.js";
import {
  homeStyles,
  groupPanoramas,
  matchRoomStyles,
  roomLookup,
} from "./roamRooms.js";

function roamBrief({ prompt, exterior, exteriorDescription } = {}) {
  return {
    prompt: prompt ?? homeStyles.原木奶油,
    exterior: exterior || "auto",
    exteriorDescription: exteriorDescription ?? "",
  };
}

const defaultBrief = roamBrief();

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

  useEffect(() => {
    const controller = new AbortController();
    const stop = pollInteriorHistory({
      load: () => api("/interior-images", { signal: controller.signal }),
      onData: (value) => {
        setRecords(value.items);
        setQueuePause(value.queue_pause || "");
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
  function refresh() {
    setRevision((n) => n + 1);
  }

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
    running: records.some((item) => item.status === "generating"),
  };
}
