import { useEffect, useRef, useState } from "react";
import rules from "../../../shared/space-rules.json" with { type: "json" };
import { api } from "../api.js";
import { limitText } from "../text.js";

const panoramaBatchLimit = rules.maxRoomsPerPanoramaBatch;

export function usePanoramaQueue({
  project,
  panoramaProject,
  previews,
  brief,
  browseUrl,
  pendingEdit,
  layoutUrl,
  refresh,
  trackSubmission,
  setVersionId,
}) {
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const live = useRef(false);
  const request = useRef(null);
  const [prepared, setPrepared] = useState(0);
  const stopRequested = useRef(false);
  const { prompt, exterior, exteriorDescription } = brief;

  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
      request.current?.abort();
    };
  }, [browseUrl, pendingEdit, layoutUrl]);

  async function perform(action, operation) {
    if (request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setError("");
    stopRequested.current = false;
    if (action === "batch") setPrepared(0);
    setBusy(action);
    try {
      if (action === "capture" || action === "batch") {
        // Let the progress indicator render before the synchronous WebGL capture.
        await new Promise((resolve) => setTimeout(resolve, 0));
        if (controller.signal.aborted) return;
      }
      await operation(controller.signal);
    } catch (err) {
      if (live.current && !controller.signal.aborted) {
        setError(err);
        refresh();
      }
    } finally {
      request.current = null;
      if (live.current) setBusy("");
    }
  }

  async function addReference(form, view, capture, signal) {
    const image = await fetch(view.image, { signal });
    form.append("view", await image.blob(), "view.jpg");
    const guide = await capture.captureGuide(view);
    signal.throwIfAborted();
    form.append("guide", guide, "guide.png");
    form.append(
      "context",
      JSON.stringify({
        projectId: project.id,
        title: limitText(project.title, 120),
        framing: "panorama",
        stylePreset: brief.stylePreset,
        roomId: view.roomId,
        roomKind: view.roomKind,
        roomName: limitText(view.roomName, 80),
        landmarks: view.landmarks,
        anchors: view.anchors,
        heading: view.heading,
        pitch: view.pitch,
        rotation: view.rotation,
        exterior,
        exteriorDescription:
          exterior === "custom" ? exteriorDescription.trim() : undefined,
      }),
    );
  }

  async function cancelPanoramas() {
    await api(`/interior-images/projects/${project.id}/cancel`, {
      method: "POST",
    });
    if (live.current) refresh();
  }

  function submitRooms(rooms, batch) {
    const action = batch ? "batch" : "submit";
    return perform(action, async (signal) => {
      const capture = panoramaProject.current;
      const stopped = () => signal.aborted || stopRequested.current;
      try {
        for (
          let offset = 0;
          offset < rooms.length;
          offset += panoramaBatchLimit
        ) {
          const form = new FormData();
          form.set("prompt", prompt.trim());
          for (const target of rooms.slice(
            offset,
            offset + panoramaBatchLimit,
          )) {
            if (stopped()) return;
            const view =
              previews.get(target.id) ??
              (await capture.captureForGeneration(target.id));
            if (stopped()) return;
            await addReference(form, view, capture, signal);
            if (batch && !stopped()) {
              setPrepared((number) => number + 1);
              await new Promise((resolve) => setTimeout(resolve, 0));
            }
          }
          if (stopped()) return;
          const endpoint = batch ? "/interior-images/batch" : "/interior-image";
          const result = await api(endpoint, {
            method: "POST",
            body: form,
            signal,
          });
          if (!signal.aborted) {
            if (!batch) setVersionId("");
            trackSubmission(batch ? result.items : [result]);
          }
        }
      } finally {
        // A request may have reached the server already. Cancel after it has settled.
        if (stopRequested.current) await cancelPanoramas();
      }
    });
  }

  function stopPanoramas() {
    if (busy === "batch" || busy === "submit") {
      stopRequested.current = true;
      setBusy("stop");
      return;
    }
    return perform("stop", cancelPanoramas);
  }

  function resumeQueue() {
    return perform("resume", async (signal) => {
      await api("/interior-images/queue/resume", { method: "POST", signal });
      if (!signal.aborted) refresh();
    });
  }

  function stopWaiting(waiting) {
    return perform("stopWaiting", async (signal) => {
      const batches = new Set(waiting.map((item) => item.batch_id));
      for (const batch of batches)
        await api("/interior-images/batches/" + batch + "/cancel", {
          method: "POST",
          signal,
        });
      if (!signal.aborted) refresh();
    });
  }

  return {
    busy,
    error,
    clearError: () => setError(""),
    perform,
    prepared,
    stopPanoramas,
    resumeQueue,
    stopWaiting,
    generateRoom(room) {
      return submitRooms([room], false);
    },
    generateBatch(items) {
      return submitRooms(
        items.map(({ room }) => room),
        true,
      );
    },
  };
}
