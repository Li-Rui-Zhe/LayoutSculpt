import { useEffect, useState } from "react";
import { terminal } from "../api.js";
import { readContext, writeContext } from "./urlContext.js";

// Keep the selected room and design brief across a trip through the 3D editor.
export function useRoamLayout(projects, surface, navigate) {
  const [roamBrief, setRoamBrief] = useState(() => {
    try {
      const saved = JSON.parse(sessionStorage.getItem("roam-layout-brief"));
      return saved?.projectId === readContext("roamEdit") ? saved : null;
    } catch {
      return null;
    }
  });
  useEffect(() => {
    try {
      if (roamBrief)
        sessionStorage.setItem("roam-layout-brief", JSON.stringify(roamBrief));
      else sessionStorage.removeItem("roam-layout-brief");
    } catch {
      // 同一页面往返仍可使用内存中的风格与窗景。
    }
  }, [roamBrief]);
  useEffect(() => {
    if (surface !== "roam" && !readContext("roamEdit")) setRoamBrief(null);
  }, [surface]);
  const editingRoamLayout =
    surface === "workspace" &&
    !!projects.job &&
    readContext("roamEdit") === projects.job.id &&
    projects.job.status === "succeeded";

  function openRoamLayout(target, roomId, brief) {
    navigate("workspace", { layoutId: target.id });
    if (target.id !== projects.selectedId) projects.select(target);
    writeContext({
      tab: "edit",
      editorView: "scene",
      roamRoom: roomId,
      roamVersion: null,
    });
    setRoamBrief({ projectId: target.id, ...brief });
  }

  const [roamLayoutPreview, setRoamLayoutPreview] = useState(null);

  useEffect(() => {
    if (
      roamLayoutPreview &&
      (roamLayoutPreview.projectId !== projects.selectedId ||
        terminal(projects.job?.status))
    )
      setRoamLayoutPreview(null);
  }, [roamLayoutPreview, projects.selectedId, projects.job?.status]);

  function returnFromRoamLayout(result, edit) {
    setRoamLayoutPreview(
      result && edit ? { projectId: result.id, ...edit } : null,
    );
    const room = readContext("roamRoom");
    navigate("roam");
    if (result) projects.select(result);
    writeContext({
      roamRoom: room,
      roamView: readContext("roamView") === "overview" ? "overview" : "white",
      roamVersion: null,
      tab: "design",
    });
    if (roamBrief?.projectId === projects.selectedId)
      setRoamBrief({
        ...roamBrief,
        projectId: result?.id || projects.selectedId,
      });
  }

  return {
    open: openRoamLayout,
    onReturn: editingRoamLayout ? returnFromRoamLayout : null,
    preview:
      roamLayoutPreview?.projectId === projects.selectedId
        ? roamLayoutPreview
        : null,
    brief: roamBrief?.projectId === projects.selectedId ? roamBrief : null,
  };
}
