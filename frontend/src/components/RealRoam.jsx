import RoomIcon from "./RoomIcon.jsx";
import { createPortal } from "react-dom";
import { ComparisonButton, ReferencePlan } from "./InlineComparison.jsx";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowUpRight,
  Box,
  Compass,
  FileImage,
  History,
  Check,
  PencilRuler,
  Layers,
  Sparkles,
  Square,
} from "lucide-react";
import { api } from "../api.js";
import { showcase } from "../catalog.js";
import {
  readContext,
  useUrlContext,
  writeContext,
} from "../hooks/urlContext.js";
import {
  loadPanoramaProject,
  panoramaDoors,
} from "../viewer/panoramaCapture.js";
import PanoramaView from "../viewer/PanoramaView.jsx";
import WhiteModelOverview from "../viewer/WhiteModelOverview.jsx";
import RoamHistory, { historyDate } from "./RoamHistory.jsx";
import LoadingProgress from "./LoadingProgress.jsx";
import LayoutLensNotice from "./LayoutLensNotice.jsx";
import WorkspaceSidebar from "./WorkspaceSidebar.jsx";
import StructureReview from "./StructureReview.jsx";
import { useRoamHistory } from "./useRoamHistory.js";
import RoamStyleFields from "./RoamStyleFields.jsx";
import "./real-roam.css";

const sample = {
  id: "sample",
  title: showcase.title,
  url: `${showcase.model_url}?v=${showcase.revision || showcase.id}`,
};
const panoramaBatchLimit = 16;
const modelSteps = ["识别户型", "布置白模", "生成模型"];
export default function RealRoam({
  projectId,
  headingHost,
  job,
  projects,
  onEditStructure,
  onEditLayout,
  initialBrief,
  layoutPreview,
  onProject,
}) {
  const project =
    projectId === "sample"
      ? sample
      : {
          id: projectId,
          title: job?.name || "当前方案",
          url: job?.result?.model_url,
        };
  const [previews, setPreviews] = useState(() => new Map());
  const [rooms, setRooms] = useState([]);
  const [roomId, setRoomId] = useState("");
  const [versionId, setVersionId] = useUrlContext("roamVersion", "");
  const [roomListOpen, setRoomListOpen] = useState(false);
  const roomListToggle = useRef(null);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [reviewActionsHost, setReviewActionsHost] = useState(null);
  const [roomError, setRoomError] = useState("");
  const [roamView, setRoamView] = useUrlContext("roamView", "room");
  const [busy, setBusy] = useState("");
  const [prepared, setPrepared] = useState(0);
  const [error, setError] = useState("");
  const panoramaProject = useRef(null);
  const [comparison, setComparison] = useState("");
  const linkedPanoramas = useMemo(() => new Set(), []);
  const live = useRef(false);
  const request = useRef(null);
  const stopRequested = useRef(false);
  const lastAutoCapture = useRef(null);
  const room = rooms.find((item) => item.id === roomId);
  const pendingEdit = !project.url && ["queued", "running"].includes(job?.status) ? layoutPreview : null;
  const previewUrl = job?.status === "running" ? job.result?.preview?.model_url : null;
  const browseUrl = project.url || pendingEdit?.url || previewUrl;
  const layoutUrl = project.id === "sample" ? showcase.layout_url : project.url ? job?.result?.layout_url : job?.result?.preview?.layout_url;
  const [loadedUrl, setLoadedUrl] = useState(null);
  const {
    brief, updateBrief, restoreBrief, findRoom, roomStates, versions,
    queuePause, historyLoaded, historyError, refresh, trackSubmission,
    checkingHistory, running, otherQueued,
  } = useRoamHistory({
    projectId: project.id,
    parent: job?.edited_of || job?.refine_of,
    model: loadedUrl === project.url ? panoramaProject.current : null,
    rooms,
    initialBrief,
  });
  const { prompt, exterior, exteriorDescription } = brief;
  const historical = versions.find(
    ({ id, status }) =>
      id === versionId && (status === "ready" || status === "failed"),
  );
  const viewRoom = historical
    ? findRoom(historical)
    : room;
  const viewName = viewRoom?.name || historical?.context.roomName || room?.name;
  const { latest, ready, matching, outdated } =
    roomStates.find((item) => item.room.id === roomId) || {};
  const roomErrorMessage = error || (historical || latest)?.error;
  const source = previews.get(roomId);
  const waiting = versions.filter(
    (item) => item.context.projectId === project.id && item.status === "queued",
  );
  const generating = running?.context?.framing === "panorama" &&
    running.context.projectId === project.id ? running : null;
  const completed = roomStates.filter(({ ready }) => ready).length;
  const matchingCount = roomStates.filter(({ matching }) => matching).length;
  const remaining = roomStates.filter(({ needsStyle }) => needsStyle);
  const changedRooms = remaining.filter(item => item.outdated && !item.ready);
  const batchRooms = changedRooms.length ? changedRooms : remaining;
  const hasBrief =
    !!prompt.trim() && (exterior !== "custom" || !!exteriorDescription.trim());
  const canGenerateRoom = project.url && room && (!historical || viewRoom?.id === room.id)
    && hasBrief && historyLoaded && !busy && !queuePause && !running && !otherQueued && !waiting.length;
  const displayed = historical || ready;
  const white = historical
    ? historical.view_url
    : source?.image || (ready || latest)?.view_url;
  const showingResult = roamView !== "white" && !!displayed?.image_url;
  const panorama = showingResult ? displayed.image_url : white;
  const viewContext =
    historical?.context ||
    (showingResult ? ready.context : source || (ready || latest)?.context);
  const compactRoom = /卧|卫生间|厕所|bedroom|toilet/i.test(viewName || "");
  const heading = viewContext?.heading;
  const pitch = viewContext?.pitch ?? (compactRoom ? -20 : -6);
  // 仅旧版示例需要用固定朝向反推未保存的接缝角。
  const preferredHeading = project.id === "sample" && viewRoom?.id === rooms[0]?.id
    ? Math.PI / 3 : undefined;
  const doors = useMemo(
    () => panoramaDoors(viewRoom, viewContext, preferredHeading),
    [viewRoom, viewContext, preferredHeading],
  );
  const awaitingReview = job?.status === "awaiting_review";
  const previewingEdit = !!pendingEdit && loadedUrl === browseUrl;
  const viewable = !!project.url || previewingEdit;
  const overview = roamView === "overview" && viewable;
  const stopped = ["failed", "cancelled"].includes(job?.status);
  const building = ["queued", "running"].includes(job?.status);
  const buildingModel = !viewable && !panorama;
  const structureOnly = job?.result?.delivery_status === "structure_ready";
  const missingItems = structureOnly ? job.result.quality?.functional_gaps ?? [] : [];
  const missingRooms = new Set(missingItems.map((item) => item.room_id));
  const missingNames = [...new Set(missingItems.map((item) => item.need))].join("、");
  const roomList = useRef(null);

  useEffect(() => {
    const list = roomList.current;
    const current = list?.querySelector('[aria-pressed="true"]');
    if (!current || !list.clientHeight) return;
    const bounds = list.getBoundingClientRect();
    const button = current.getBoundingClientRect();
    if (button.top < bounds.top) list.scrollTop += button.top - bounds.top;
    if (button.bottom > bounds.bottom) list.scrollTop += button.bottom - bounds.bottom;
  }, [roomId, roomListOpen]);

  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
      request.current?.abort();
    };
  }, []);
  useEffect(() => {
    setLoadedUrl(null);
    setRooms([]);
    setRoomId("");
    setPreviews(new Map());
    setRoomError("");
    lastAutoCapture.current = null;
    if (!browseUrl) return;
    let current = true;
    loadPanoramaProject(browseUrl, pendingEdit, layoutUrl)
      .then((loaded) => {
        if (!current) {
          loaded.dispose();
          return;
        }
        panoramaProject.current = loaded;
        setLoadedUrl(browseUrl);
        const available = loaded.rooms;
        setRooms(available);
        const savedRoomId = readContext("roamRoom");
        const savedRoom = available.find(({ id }) => id === savedRoomId);
        setRoomId(savedRoom?.id || available[0]?.id || "");
        setRoomError(available.length ? "" : "当前模型里没有可取景的房间。");
      })
      .catch(() => {
        if (current) setRoomError("暂时无法读取房间，请刷新页面重试。");
      });
    return () => {
      current = false;
      request.current?.abort();
      panoramaProject.current?.dispose();
      panoramaProject.current = null;
    };
  }, [browseUrl, pendingEdit, layoutUrl]);
  useEffect(() => {
    if (historical && viewRoom?.id && viewRoom.id !== roomId) {
      setRoomId(viewRoom.id);
      writeContext({ roamRoom: viewRoom.id });
    }
  }, [historical, viewRoom?.id, roomId]);

  async function perform(action, operation) {
    if (request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setError("");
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
        setError(err.message);
        refresh();
      }
    } finally {
      request.current = null;
      if (live.current) setBusy("");
    }
  }

  function prepare(target) {
    return perform("capture", async (signal) => {
      const next = panoramaProject.current.capture(target.id);
      if (!signal.aborted)
        setPreviews((items) => new Map(items).set(target.id, next));
    });
  }

  // 白模取景只依赖本地模型，历史接口仅影响写实全景。
  useEffect(() => {
    if (
      overview ||
      !viewable ||
      !room ||
      !panoramaProject.current ||
      source ||
      (ready && roamView !== "white") ||
      historical ||
      busy ||
      lastAutoCapture.current === room.id
    )
      return;
    lastAutoCapture.current = room.id;
    void prepare(room);
  }, [overview, viewable, room, source, ready, historical, busy, roamView]);

  function selectRoom(id) {
    if (roomListOpen) {
      setRoomListOpen(false);
      roomListToggle.current?.focus();
    }
    if (id === roomId && !historical && !overview) return;
    const target = roomStates.find((item) => item.room.id === id);
    if (!target) return;
    setComparison("");
    if (roamView !== "white") setRoamView("room");
    setRoomId(id);
    writeContext({ roamRoom: id });
    setVersionId("");
    setError("");
    lastAutoCapture.current = null;
  }

  function openVersion(item) {
    setRoomListOpen(false);
    setComparison("");
    const target = findRoom(item);
    if (target) {
      setRoomId(target.id);
      writeContext({ roamRoom: target.id });
    }
    setVersionId(item.id);
    setRoamView(item.image_url ? "room" : "white");
    setHistoryOpen(false);
  }

  async function addReference(form, view, signal) {
    const image = await fetch(view.image, { signal });
    form.append("view", await image.blob(), "view.jpg");
    const guide = await panoramaProject.current.captureGuide(view);
    signal.throwIfAborted();
    form.append("guide", guide, "guide.png");
    form.append(
      "context",
      JSON.stringify({
        projectId: project.id,
        title: Array.from(project.title).slice(0, 120).join(""),
        framing: "panorama",
        roomId: view.roomId,
        roomName: Array.from(view.roomName).slice(0, 80).join(""),
        landmarks: view.landmarks,
        anchors: view.anchors,
        heading: view.heading,
        pitch: projects.health?.capabilities?.includes("panorama_pitch") ? view.pitch : undefined,
        rotation: view.rotation,
        exterior,
        exteriorDescription:
          exterior === "custom" ? exteriorDescription.trim() : undefined,
      }),
    );
  }

  async function cancelPanoramas() {
    await api(`/interior-images/projects/${project.id}/cancel`, { method: "POST" });
    if (live.current) refresh();
  }

  function submitPanoramas(action, operation) {
    return perform(action, async (signal) => {
      stopRequested.current = false;
      try {
        await operation(signal);
      } finally {
        // 提交中的请求可能已经入队，等服务器应答后再停止，避免漏掉这一批。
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

  function roomActionLabel() {
    if (busy === "submit") return "正在提交…";
    if (!queuePause && !generating && !waiting.length) {
      if (running && running.context?.framing !== "panorama") return "效果图生成中，请稍候";
      if (running || otherQueued) return "其他方案正在生成全景";
    }
    if (overview && room) return `${ready ? "重新生成" : "生成"}${room.name}全景`;
    if (ready) return "重新生成本房间";
    return outdated ? "更新本房间全景" : "生成本房间";
  }

  function generate(event) {
    event.preventDefault();
    if (!canGenerateRoom) return;
    if (!overview) setRoamView("room");
    return submitPanoramas("submit", async (signal) => {
      const view = source ?? await panoramaProject.current.captureForGeneration(room.id);
      if (signal.aborted || stopRequested.current) return;
      const form = new FormData();
      form.set("prompt", prompt.trim());
      await addReference(form, view, signal);
      if (stopRequested.current) return;
      const value = await api("/interior-image", {
        method: "POST",
        body: form,
        signal,
      });
      if (!signal.aborted) {
        setVersionId("");
        trackSubmission([value]);
      }
    });
  }

  function generateRemaining() {
    if (!project.url || checkingHistory || busy || queuePause || !remaining.length || !hasBrief || !historyLoaded) return;
    setRoamView("room");
    setPrepared(0);
    return submitPanoramas("batch", async (signal) => {
      const capture = panoramaProject.current;
      for (
        let offset = 0;
        offset < batchRooms.length;
        offset += panoramaBatchLimit
      ) {
        const form = new FormData();
        form.set("prompt", prompt.trim());
        for (const { room: target } of batchRooms.slice(
          offset,
          offset + panoramaBatchLimit,
        )) {
          if (signal.aborted || stopRequested.current) return;
          const view = previews.get(target.id) ?? await capture.captureForGeneration(target.id);
          if (signal.aborted || stopRequested.current) return;
          await addReference(form, view, signal);
          setPrepared((number) => number + 1);
          await new Promise((resolve) => setTimeout(resolve, 0));
        }
        if (signal.aborted || stopRequested.current) return;
        const { items } = await api("/interior-images/batch", {
          method: "POST",
          body: form,
          signal,
        });
        if (!signal.aborted) trackSubmission(items);
      }
    });
  }

  function resumeQueue() {
    return perform("resume", async (signal) => {
      await api("/interior-images/queue/resume", { method: "POST", signal });
      if (!signal.aborted) refresh();
    });
  }

  function stopWaiting() {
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

  const stopModelButton = building && (
    <button type="button" className="secondary-button" disabled={!!busy}
      onClick={() => perform("stopModel", () => projects.cancel(job.id))}>
      <Square size={13} /> {busy === "stopModel" ? "正在停止…" : "停止生成"}
    </button>
  );
  const stopWaitingButton = waiting.length > 0 && (
    <button className="text-button" type="button" disabled={!!busy} onClick={stopWaiting}>
      {generating ? "仅停止排队" : "停止排队"}
    </button>
  );
  const pausePanel = queuePause && (
    <section className="roam-batch" aria-labelledby="roam-pause-title">
      <div className="roam-batch-heading">
        <h2 id="roam-pause-title"><Layers size={16} /> 全景队列已暂停</h2>
        {stopWaitingButton}
      </div>
      <p role="status">{queuePause}</p>
      <button className="primary-button" type="button" disabled={!!busy} onClick={resumeQueue}>
        {busy === "resume" ? "正在恢复…" : otherQueued ? "恢复所有方案的全景队列" : "继续生成排队的全景"}
      </button>
    </section>
  );
  const waitingText = waiting.length ? waiting.length + (queuePause ? " 间已暂停" : " 间排队") : "";
  const submitting = busy === "batch" || busy === "submit";
  const progressText = {
    batch: "准备白模底图 " + prepared + " 张",
    submit: "正在提交全景",
    stop: "正在停止生成…",
  }[busy] || [
    generating && (generating.context.roomName || "全景") + "生成中",
    waitingText,
  ].filter(Boolean).join(" · ");
  const progressPanel = progressText && (
    <section className="roam-batch" aria-labelledby="roam-batch-title">
      <div className="roam-batch-heading">
        <h2 id="roam-batch-title"><Layers size={16} /> 全景进度</h2>
        <span>{matchingCount} / {rooms.length}</span>
      </div>
      <LoadingProgress compact indeterminate label={progressText}
        operationKey={project.id} showSlow={false} />
      <div className="roam-stop-actions">
        {(generating || submitting || busy === "stop") && (
          <button type="button" className="secondary-button"
            disabled={!!busy && !submitting} onClick={stopPanoramas}>
            <Square size={13} /> {busy === "stop" ? "正在停止…" : "停止生成"}
          </button>
        )}
        {stopWaitingButton}
      </div>
    </section>
  );

  const compareOverview = comparison === "plan" && !!job?.source_url;
  const comparePanorama = comparison === "panorama" && showingResult && !!displayed?.view_url;
  const comparePlanButton = (label) => job?.source_url && (
    <ComparisonButton label={label} active={compareOverview}
      onClick={() => setComparison(compareOverview ? "" : "plan")} />
  );
  const pageHeading = (
    <header className="task-heading">
      <div className="project-title">
        <h1 id="roam-title" title={project.title}>真实漫游 · {project.title}</h1>
      </div>
      <div className="project-actions">
        <button type="button" className="secondary-button export-button" onClick={() => setHistoryOpen(true)}>
          <History size={15} /> 漫游历史
        </button>
      </div>
    </header>
  );

  return (
    <section className="real-roam" aria-labelledby="roam-title">
      {headingHost ? createPortal(pageHeading, headingHost) : pageHeading}
      {structureOnly && (
        <p className="roam-model-status">
          {missingRooms.size ? `${missingRooms.size} 个房间还缺${missingNames}。` : "户型结构已生成，家具待补齐。"}
          <button type="button" className="text-button" disabled={!!busy}
            onClick={() => perform("furnish", () => projects.refine(job.id))}>
            {busy === "furnish" ? "正在提交…" : "继续布置家具"}
          </button>
        </p>
      )}
      {previewingEdit && (
        <div className="roam-model-status" role="status">
          已显示修改后的白模，正在后台保存完整模型。{stopModelButton}
        </div>
      )}
      {buildingModel ? (
        <div className="roam-layout roam-preparation">
          {awaitingReview ? (
            <StructureReview
              key={job.id}
              job={job}
              projects={projects}
              onEdit={onEditStructure}
              actionsHost={reviewActionsHost}
              inRoam
            />
          ) : previewUrl && panoramaProject.current ? (
            <div className="roam-stage">
              <div className="roam-compare-tools">{comparePlanButton("原图与结构初稿对照")}</div>
              <div className="roam-preview-pair" data-compare={compareOverview}>
                {compareOverview && <ReferencePlan src={job.source_url} />}
                <WhiteModelOverview project={panoramaProject.current} />
              </div>
            </div>
          ) : job?.edited_of && !stopped ? (
            <div className="roam-stage roam-placeholder"><LoadingProgress indeterminate label="正在载入修改后的白模" /></div>
          ) : job?.source_url ? (
            <figure className="roam-build-plan">
              <figcaption>
                <FileImage size={15} /> 原始户型图
              </figcaption>
              <a
                href={job.source_url}
                target="_blank"
                rel="noreferrer"
                aria-label="放大原始户型图"
              >
                <img src={job.source_url} alt="本次上传的户型图" />
              </a>
            </figure>
          ) : null}
          <WorkspaceSidebar
            label="漫游进度侧栏"
            className="roam-preparation-sidebar"
          >
            <h2>
              {awaitingReview
                ? "漫游进度"
                : stopped
                  ? "白模未完成"
                  : job?.edited_of ? "正在保存新版布局" : previewUrl ? "结构初稿已就绪，正在完善白模" : "正在准备漫游白模"}
            </h2>
            {awaitingReview ? (
              <ol className="roam-steps">
                <li aria-current="step">
                  <strong>核对户型</strong>
                  <span>检查墙体和门窗的位置</span>
                </li>
                <li>生成白模</li>
                <li>按房间生成全景</li>
              </ol>
            ) : stopped ? (
              <p role="status">{job.error || job.stage}</p>
            ) : (
              <LoadingProgress
                compact
                label={job?.stage || "正在读取任务"}
                progress={job?.progress}
                indeterminate={!job}
                operationKey={project.id}
                steps={job?.edited_of ? undefined : modelSteps}
                step={job?.progress >= 82 ? 2 : job?.progress >= 58 ? 1 : 0}
              />
            )}
            <LayoutLensNotice events={projects.events} />
            {error && <p role="alert">{error}</p>}
            {awaitingReview && (
              <div className="roam-review-actions" ref={setReviewActionsHost} />
            )}
            {!awaitingReview && (
              <div className="roam-sidebar-actions">
                {stopModelButton}
                {stopped && job.result?.failure?.code !== "input_image_rejected" && (
                  <button type="button" className="primary-button" disabled={!!busy}
                    onClick={() => perform("continue", () => projects.continue(job.id, { revision: job.updated_at }))}>
                    {busy === "continue" ? "正在继续…" : "继续生成"}
                  </button>
                )}
                <button className="secondary-button" onClick={onProject}>
                  查看任务 <ArrowUpRight size={15} />
                </button>
              </div>
            )}
          </WorkspaceSidebar>
        </div>
      ) : (
        <div className="roam-layout">
          <div className="roam-stage">
            <nav className="workspace-tabs roam-tabs" aria-label="漫游视图">
              <button
                type="button"
                className={overview ? "active" : ""}
                aria-pressed={overview}
                disabled={!viewable}
                onClick={() => { setComparison(""); setRoamView("overview"); }}
              >
                <Layers size={15} /> 整屋俯视
              </button>
              <button
                type="button"
                className={!overview && !!white && !showingResult ? "active" : ""}
                aria-pressed={!overview && !!white && !showingResult}
                disabled={(!room || !!busy) && !white}
                onClick={() => {
                  setComparison("");
                  setRoamView("white");
                  if (!white) void prepare(room);
                }}
              >
                <Box size={15} /> 室内白模
              </button>
              <button
                type="button"
                className={!overview && showingResult ? "active" : ""}
                aria-pressed={!overview && showingResult}
                title={displayed?.image_url ? "查看已生成的全景" : "请先为这个房间生成写实全景"}
                disabled={!displayed?.image_url}
                onClick={() => {
                  setComparison("");
                  setRoamView("room");
                }}
              >
                <Sparkles size={15} /> 写实全景
              </button>
              <div className="roam-compare-tools">
                {overview && panoramaProject.current && comparePlanButton("原图与整屋白模对照")}
                {!overview && displayed?.view_url && displayed?.image_url && (
                  <ComparisonButton label="白模与写实全景对照" active={comparePanorama}
                    onClick={() => {
                      setComparison(comparePanorama ? "" : "panorama");
                      setRoamView("room");
                    }}>白模对照</ComparisonButton>
                )}
              </div>
            </nav>
            {!overview && (progressText || roomErrorMessage) && (
              <p className="roam-stage-status" role="status">
                {roomErrorMessage || progressText}
              </p>
            )}
            <div className="roam-preview-pair" data-compare={overview ? compareOverview : comparePanorama}>
              {overview && compareOverview && <ReferencePlan src={job.source_url} />}
              {!overview && comparePanorama && (
                <PanoramaView src={displayed.view_url} label="生成时的白模全景" caption="白模" linkedViews={linkedPanoramas}
                  initialHeading={heading == null ? preferredHeading : heading * Math.PI / 180}
                  initialPitch={pitch * Math.PI / 180} />
              )}
              {overview && panoramaProject.current ? (
                <WhiteModelOverview project={panoramaProject.current} onRoomChange={selectRoom} />
              ) : overview ? (
                <div className="roam-placeholder" role="status">
                  {roomError || "正在读取整屋白模…"}
                </div>
              ) : panorama ? (
                <PanoramaView
                  key={viewRoom?.id || historical?.id || roomId}
                  src={panorama}
                  initialHeading={
                    heading == null ? preferredHeading : (heading * Math.PI) / 180
                  }
                  initialPitch={(pitch * Math.PI) / 180}
                  label={showingResult ? "写实全景" : "白模全景"}
                  smoothSeam={showingResult}
                  linkedViews={showingResult ? linkedPanoramas : undefined}
                  caption={comparePanorama ? "写实全景" : showingResult ? undefined : "室内白模 · 查看空间布局"}
                  doors={doors}
                  onRoomChange={selectRoom}
                />
              ) : busy === "capture" || (!room && !roomError) ? (
                <div className="roam-placeholder roam-capture-progress">
                  <LoadingProgress
                    indeterminate
                    label={busy === "capture" ? "正在取景" : "正在读取房间"}
                    detail={
                      busy === "capture"
                        ? "正在从室内站位采集白模全景。"
                        : undefined
                    }
                  />
                </div>
              ) : (
                <div className="roam-placeholder">
                  <Compass size={40} />
                  <strong>{room ? "准备全景" : "暂时无法取景"}</strong>
                  <p>{roomError || "查看白模，或直接生成写实全景。"}</p>
                  {room && (
                    <button
                      className="secondary-button"
                      disabled={!!busy}
                      onClick={() => prepare(room)}
                    >
                      <Box size={16} /> 查看白模
                    </button>
                  )}
                </div>
              )}
            </div>
            <footer className="roam-viewbar">
              <span>
                <strong>{overview ? "整屋白模" : viewName || project.title}</strong>
                {overview && <small className="roam-pick-tip">点房间进入</small>}
                <small className="roam-gesture">
                  {overview ? "拖动旋转 · 滚轮缩放" : "拖动环顾 · 点门口切换房间"}
                </small>
                {!overview && viewRoom && rooms.length > 1 && (
                  <select className="roam-quick-room" aria-label="切换当前房间"
                    value={viewRoom.id} onChange={(event) => selectRoom(event.target.value)}>
                    {rooms.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
                  </select>
                )}
              </span>
              {project.url && (project.id === "sample" || job?.status === "succeeded") && (
                <button type="button" className="secondary-button" disabled={!!busy}
                  title={project.id === "sample" ? "在独立副本中调整示例布局" : "调整墙体、门窗和家具"}
                  onClick={() => perform("edit", async signal => {
                    const target = project.id === "sample" ? await projects.copySample("roam") : job;
                    if (!signal.aborted) onEditLayout(target, viewRoom?.id || roomId, { prompt, exterior, exteriorDescription });
                  })}>
                  <PencilRuler size={15} /> {busy === "edit" ? "正在打开…" : "调整布局"}
                </button>
              )}
            </footer>
            {historical && !overview && (
              <div className="roam-version-bar">
                <span>
                  <History size={15} /> 历史版本 ·{" "}
                  {historyDate.format(new Date(historical.created_at))}
                </span>
                <div>
                  <button type="button" onClick={() => restoreBrief(historical)}>
                    沿用设置
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setVersionId("");
                      setRoamView("room");
                    }}
                  >
                    返回最新
                  </button>
                </div>
              </div>
            )}
          </div>
          <WorkspaceSidebar
            label="真实漫游侧栏"
            header={submitting || busy === "stop" ? progressPanel : pausePanel || progressPanel}
            className="roam-sidebar"
            compactToggle={`房间与生成 · ${rooms.length} 间`}
            compactExpanded={roomListOpen}
            onCompactChange={setRoomListOpen}
            toggleRef={roomListToggle}
          >
            <div className="roam-room-panel">
              <div className="room-panel-heading">
                <h2>房间</h2>
                {rooms.length > 0 && <span>写实全景 {completed} / {rooms.length}</span>}
              </div>
              {rooms.length > 0 && (
                <div className="roam-rooms" ref={roomList} role="group" aria-label="切换房间">
                  {roomStates.map(
                    ({
                      room: item,
                      latest: record,
                      active,
                      ready: complete,
                      inherited, outdated,
                    }) => {
                      const status =
                        active?.status === "generating"
                          ? "生成中"
                          : active?.status === "queued"
                            ? (queuePause ? "已暂停" : "排队中")
                            : record?.status === "failed"
                              ? "可重试"
                              : complete
                                ? (inherited ? "已沿用" : "已生成")
                                : outdated && !checkingHistory ? "布局已变，待更新" : "白模";
                      const needsFurniture = structureOnly && missingRooms.has(item.id) && !active;
                      return (
                        <button
                          key={item.id}
                          type="button"
                          aria-label={`${item.name} · ${needsFurniture ? "待布置" : status}`}
                          aria-pressed={item.id === roomId}
                          onClick={() => selectRoom(item.id)}
                        >
                          <RoomIcon name={item.name} />
                          <span>{item.name}</span>
                          {needsFurniture ? (
                            <small data-status="待布置">待布置</small>
                          ) : status === "已生成" ? (
                            <Check size={13} aria-hidden="true" />
                          ) : status !== "白模" && (
                            <small data-status={status}>{status}</small>
                          )}
                        </button>
                      );
                    },
                  )}
                </div>
              )}

            </div>
            <div className="roam-generation">
              <form className="roam-form" onSubmit={generate}>
                <RoamStyleFields
                  brief={brief}
                  updateBrief={updateBrief}
                  busy={busy}
                  hasBrief={hasBrief}
                  styleChanged={showingResult && !historical && !matching}
                />
                {remaining.length > 0 && !queuePause && (
                  <button
                    className="primary-button"
                    type="button"
                    disabled={!project.url || checkingHistory || !!busy || !hasBrief || !historyLoaded}
                    onClick={generateRemaining}
                  >
                    <Layers size={16} />{" "}
                    {checkingHistory ? "正在核对已有全景" : changedRooms.length ? "更新受影响的全景" : matchingCount ? "生成剩余房间" : completed ? "按当前风格生成整屋" : "生成整屋全景"}（
                    {batchRooms.length}）
                  </button>
                )}
                <button
                  type="submit"
                  className={
                    remaining.length ? "secondary-button" : "primary-button"
                  }
                  disabled={!canGenerateRoom}
                >
                  <Sparkles size={16} /> {roomActionLabel()}
                </button>
                {overview && roomErrorMessage && <p role="alert" className="roam-error">{roomErrorMessage}</p>}
                {historyError && (
                  <button
                    type="button"
                    className="text-button"
                    onClick={refresh}
                  >
                    重试读取全景记录
                  </button>
                )}
                <p>生成时会将白模、家具区域图和全屋装修描述一起发送给 ImageGen。</p>
              </form>
            </div>
          </WorkspaceSidebar>
        </div>
      )}
      {historyOpen && (
        <RoamHistory
          records={versions}
          projectId={project.id}
          projectTitle={project.title}
          loading={!historyLoaded && !historyError}
          error={historyError}
          onRetry={refresh}
          onClose={() => setHistoryOpen(false)}
          onOpen={openVersion}
        />
      )}
    </section>
  );
}
