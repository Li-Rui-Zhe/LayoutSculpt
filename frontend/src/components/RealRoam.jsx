import { sampleRooms, viewLabels } from "../sampleLabels.js";
import { usePanoramaQueue } from "./usePanoramaQueue.js";
import { displayApiError, generationError } from "../apiErrors.js";
import { useTranslation } from "react-i18next";
import { furnitureNeedLabel, jobStageLabel } from "../jobStages.js";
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
  const { t, i18n } = useTranslation();
  const edited = job?.operation === "edit";
  const project =
    projectId === "sample"
      ? sample
      : {
          id: projectId,
          title: job?.name || t("renders.currentDesign"),
          url: job?.result?.model_url,
        };
  const [previews, setPreviews] = useState(() => new Map());
  const [sourceRooms, setRooms] = useState([]);
  const isSample = project.id === "sample";
  const rooms = useMemo(
    () => isSample ? sampleRooms(sourceRooms, i18n.language) : sourceRooms,
    [isSample, sourceRooms, i18n.language],
  );
  const [roomId, setRoomId] = useState("");
  const [versionId, setVersionId] = useUrlContext("roamVersion", "");
  const [roomListOpen, setRoomListOpen] = useState(false);
  const roomListToggle = useRef(null);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [reviewActionsHost, setReviewActionsHost] = useState(null);
  const [roomErrorKey, setRoomError] = useState("");
  const roomError = roomErrorKey && t(roomErrorKey);
  const [roamView, setRoamView] = useUrlContext("roamView", "room");
  const panoramaProject = useRef(null);
  const [comparison, setComparison] = useState("");
  const linkedPanoramas = useMemo(() => new Set(), []);
  const lastAutoCapture = useRef(null);
  const room = rooms.find((item) => item.id === roomId);
  const pendingEdit =
    !project.url && ["queued", "running"].includes(job?.status)
      ? layoutPreview
      : null;
  const previewUrl =
    job?.status === "running" ? job.result?.preview?.model_url : null;
  const browseUrl = project.url || pendingEdit?.url || previewUrl;
  const layoutUrl =
    project.id === "sample"
      ? showcase.layout_url
      : project.url
        ? job?.result?.layout_url
        : job?.result?.preview?.layout_url;
  const [loadedUrl, setLoadedUrl] = useState(null);
  const {
    brief,
    updateBrief,
    restoreBrief,
    findRoom,
    roomStates,
    versions,
    queuePause,
    historyLoaded,
    historyError,
    refresh,
    trackSubmission,
    checkingHistory,
    running,
    otherQueued,
  } = useRoamHistory({
    projectId: project.id,
    parent: ["edit", "refine"].includes(job?.operation) ? job.parent_id : null,
    model: loadedUrl === project.url ? panoramaProject.current : null,
    rooms,
    initialBrief,
  });
  const {
    busy, error, clearError, perform, prepared,
    stopPanoramas, resumeQueue, stopWaiting, generateRoom, generateBatch,
  } = usePanoramaQueue({
    project, panoramaProject, previews, brief, refresh, trackSubmission, setVersionId,
    browseUrl, pendingEdit, layoutUrl,
  });
  const { prompt, exterior, exteriorDescription } = brief;
  const historical = versions.find(
    ({ id, status }) =>
      id === versionId && (status === "ready" || status === "failed"),
  );
  const viewRoom = historical ? findRoom(historical) : room;
  const viewName = viewRoom?.name || viewLabels(historical?.context, i18n.language)?.roomName || room?.name;
  const { latest, ready, matching, outdated } =
    roomStates.find((item) => item.room.id === roomId) || {};
  const roomRecord = historical || latest;
  const roomErrorMessage = error || (roomRecord?.error && roomRecord);
  const source = previews.get(roomId);
  const waiting = versions.filter(
    (item) => item.context.projectId === project.id && item.status === "queued",
  );
  const generating =
    running?.context?.framing === "panorama" &&
    running.context.projectId === project.id
      ? running
      : null;
  const completed = roomStates.filter(({ ready }) => ready).length;
  const matchingCount = roomStates.filter(({ matching }) => matching).length;
  const remaining = roomStates.filter(({ needsStyle }) => needsStyle);
  const changedRooms = remaining.filter((item) => item.outdated && !item.ready);
  const batchRooms = changedRooms.length ? changedRooms : remaining;
  const hasBrief =
    !!prompt.trim() && (exterior !== "custom" || !!exteriorDescription.trim());
  const canGenerateRoom =
    project.url &&
    room &&
    (!historical || viewRoom?.id === room.id) &&
    hasBrief &&
    historyLoaded &&
    !busy &&
    !queuePause &&
    !running &&
    !otherQueued &&
    !waiting.length;
  const displayed = historical || ready;
  const white = historical
    ? historical.view_url
    : source?.image || (ready || latest)?.view_url;
  const showingResult = roamView !== "white" && !!displayed?.image_url;
  const panorama = showingResult ? displayed.image_url : white;
  const viewContext =
    historical?.context ||
    (showingResult ? ready.context : source || (ready || latest)?.context);
  const compactRoom = ["bedroom", "bathroom", "shower_room", "sauna"].includes(
    viewRoom?.kind,
  );
  const heading = viewContext?.heading;
  const pitch = viewContext?.pitch ?? (compactRoom ? -20 : -6);
  const doors = useMemo(
    () => {
      const targets = panoramaDoors(viewRoom, viewContext);
      return isSample ? sampleRooms(targets, i18n.language) : targets;
    },
    [viewRoom, viewContext, isSample, i18n.language],
  );
  const awaitingReview = job?.status === "awaiting_review";
  const previewingEdit = !!pendingEdit && loadedUrl === browseUrl;
  const viewable = !!project.url || previewingEdit;
  const overview = roamView === "overview" && viewable;
  const stopped = ["failed", "cancelled"].includes(job?.status);
  const building = ["queued", "running"].includes(job?.status);
  const buildingModel = !viewable && !panorama;
  const structureOnly = job?.result?.delivery_status === "structure_ready";
  const missingItems = structureOnly
    ? (job.result.quality?.functional_gaps ?? [])
    : [];
  const missingRooms = new Set(missingItems.map((item) => item.room_id));
  const missingNames = [
    ...new Set(missingItems.map((item) => furnitureNeedLabel(item, t))),
  ].join(i18n.language === "zh" ? "、" : ", ");
  const roomList = useRef(null);

  useEffect(() => {
    const list = roomList.current;
    const current = list?.querySelector('[aria-pressed="true"]');
    if (!current || !list.clientHeight) return;
    const bounds = list.getBoundingClientRect();
    const button = current.getBoundingClientRect();
    if (button.top < bounds.top) list.scrollTop += button.top - bounds.top;
    if (button.bottom > bounds.bottom)
      list.scrollTop += button.bottom - bounds.bottom;
  }, [roomId, roomListOpen]);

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
        setRoomError(available.length ? "" : "roam.noRooms");
      })
      .catch(() => {
        if (current) setRoomError("roam.loadFailed");
      });
    return () => {
      current = false;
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
    clearError();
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

  function roomActionLabel() {
    if (busy === "submit") return t("roam.submitting");
    if (!queuePause && !generating && !waiting.length) {
      if (running && running.context?.framing !== "panorama")
        return t("roam.wait");
      if (running || otherQueued) return t("roam.other");
    }
    if (overview && room)
      return t(ready ? "roam.redo" : "roam.generate", { name: room.name });
    if (ready) return t("roam.redoRoom");
    return outdated ? t("roam.update") : t("roam.generateRoom");
  }

  function generate(event) {
    event.preventDefault();
    if (!canGenerateRoom) return;
    if (!overview) setRoamView("room");
    return generateRoom(room);
  }

  function generateRemaining() {
    if (
      !project.url ||
      checkingHistory ||
      busy ||
      queuePause ||
      !remaining.length ||
      !hasBrief ||
      !historyLoaded
    )
      return;
    setRoamView("room");
    return generateBatch(batchRooms);
  }

  const stopModelButton = building && (
    <button
      type="button"
      className="secondary-button"
      disabled={!!busy}
      onClick={() => perform("stopModel", () => projects.cancel(job.id))}
    >
      <Square size={13} />{" "}
      {busy === "stopModel" ? t("roam.stopping") : t("roam.stop")}
    </button>
  );
  const stopWaitingButton = waiting.length > 0 && (
    <button
      className="text-button"
      type="button"
      disabled={!!busy}
      onClick={() => stopWaiting(waiting)}
    >
      {generating ? t("roam.stopPending") : t("roam.stopQueue")}
    </button>
  );
  const pausePanel = queuePause && (
    <section className="roam-batch" aria-labelledby="roam-pause-title">
      <div className="roam-batch-heading">
        <h2 id="roam-pause-title">
          <Layers size={16} /> {t("roam.queuePaused")}
        </h2>
        {stopWaitingButton}
      </div>
      <p role="status">{displayApiError(queuePause, t)}</p>
      <button
        className="primary-button"
        type="button"
        disabled={!!busy}
        onClick={resumeQueue}
      >
        {busy === "resume"
          ? t("roam.resuming")
          : otherQueued
            ? t("roam.resumeAll")
            : t("roam.resume")}
      </button>
    </section>
  );
  const waitingText = waiting.length
    ? t(queuePause ? "roam.pausedCount" : "roam.waitingCount", {
        count: waiting.length,
      })
    : "";
  const submitting = busy === "batch" || busy === "submit";
  const progressText =
    {
      batch: t("roam.prepare", { count: prepared }),
      submit: t("roam.submit"),
      stop: t("roam.stopProgress"),
    }[busy] ||
    [
      generating &&
        t("roam.generatingRoom", {
          room: viewLabels(generating.context, i18n.language).roomName || t("roam.fallback"),
        }),
      waitingText,
    ]
      .filter(Boolean)
      .join(" · ");
  const progressPanel = progressText && (
    <section className="roam-batch" aria-labelledby="roam-batch-title">
      <div className="roam-batch-heading">
        <h2 id="roam-batch-title">
          <Layers size={16} /> {t("roam.progress")}
        </h2>
        <span>
          {matchingCount} / {rooms.length}
        </span>
      </div>
      <LoadingProgress
        compact
        indeterminate
        label={progressText}
        operationKey={project.id}
        showSlow={false}
      />
      <div className="roam-stop-actions">
        {(generating || submitting || busy === "stop") && (
          <button
            type="button"
            className="secondary-button"
            disabled={!!busy && !submitting}
            onClick={stopPanoramas}
          >
            <Square size={13} />{" "}
            {busy === "stop" ? t("roam.stopping") : t("roam.stop")}
          </button>
        )}
        {stopWaitingButton}
      </div>
    </section>
  );

  const compareOverview = comparison === "plan" && !!job?.source_url;
  const comparePanorama =
    comparison === "panorama" && showingResult && !!displayed?.view_url;
  const comparePlanButton = (label) =>
    job?.source_url && (
      <ComparisonButton
        label={label}
        active={compareOverview}
        onClick={() => setComparison(compareOverview ? "" : "plan")}
      />
    );
  const displayTitle =
    project.id === "sample" ? t("shell.showcase") : project.title;
  const pageHeading = (
    <header className="task-heading">
      <div className="project-title">
        <h1 id="roam-title" title={displayTitle}>
          {t("shell.roam")} · {displayTitle}
        </h1>
      </div>
      <div className="project-actions">
        <button
          type="button"
          className="secondary-button export-button"
          aria-label={t("roam.history")}
          title={t("roam.history")}
          onClick={() => setHistoryOpen(true)}
        >
          <History size={15} /> <span>{t("roam.history")}</span>
        </button>
      </div>
    </header>
  );

  return (
    <section className="real-roam" aria-labelledby="roam-title">
      {headingHost ? createPortal(pageHeading, headingHost) : pageHeading}
      {structureOnly && (
        <p className="roam-model-status">
          {missingRooms.size
            ? t("roam.missing", {
                count: missingRooms.size,
                items: missingNames,
              })
            : t("roam.needsFurniture")}
          <button
            type="button"
            className="text-button"
            disabled={!!busy}
            onClick={() => perform("furnish", () => projects.refine(job.id))}
          >
            {busy === "furnish"
              ? t("roam.submitting")
              : t("workspace.continue")}
          </button>
        </p>
      )}
      {previewingEdit && (
        <div className="roam-model-status" role="status">
          {t("roam.saving")}
          {stopModelButton}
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
              <div className="roam-compare-tools">
                {comparePlanButton(t("roam.compareDraft"))}
              </div>
              <div className="roam-preview-pair" data-compare={compareOverview}>
                {compareOverview && <ReferencePlan src={job.source_url} />}
                <WhiteModelOverview project={panoramaProject.current} />
              </div>
            </div>
          ) : edited && !stopped ? (
            <div className="roam-stage roam-placeholder">
              <LoadingProgress indeterminate label={t("roam.loadingEdited")} />
            </div>
          ) : job?.source_url ? (
            <figure className="roam-build-plan">
              <figcaption>
                <FileImage size={15} /> {t("workspace.originalPlan")}
              </figcaption>
              <a
                href={job.source_url}
                target="_blank"
                rel="noreferrer"
                aria-label={t("review.zoom")}
              >
                <img src={job.source_url} alt={t("roam.uploaded")} />
              </a>
            </figure>
          ) : null}
          <WorkspaceSidebar
            label={t("roam.progressPanel")}
            className="roam-preparation-sidebar"
          >
            <h2>
              {awaitingReview
                ? t("roam.tourProgress")
                : stopped
                  ? t("roam.unfinished")
                  : edited
                    ? t("roam.savingLayout")
                    : previewUrl
                      ? t("roam.initial")
                      : t("roam.preparing")}
            </h2>
            {awaitingReview ? (
              <ol className="roam-steps">
                <li aria-current="step">
                  <strong>{t("review.heading")}</strong>
                  <span>{t("roam.check")}</span>
                </li>
                <li>{t("roam.buildWhite")}</li>
                <li>{t("roam.perRoom")}</li>
              </ol>
            ) : stopped ? (
              <p role="status">
                {generationError(job, t) || jobStageLabel(job, t)}
              </p>
            ) : (
              <LoadingProgress
                compact
                label={jobStageLabel(job, t) || t("roam.loading")}
                progress={job?.progress}
                indeterminate={!job}
                operationKey={project.id}
                steps={
                  edited
                    ? undefined
                    : [t("roam.recognize"), t("roam.furnish"), t("roam.build")]
                }
                step={job?.progress >= 82 ? 2 : job?.progress >= 58 ? 1 : 0}
              />
            )}
            <LayoutLensNotice events={projects.events} />
            {error && <p role="alert">{displayApiError(error, t)}</p>}
            {awaitingReview && (
              <div className="roam-review-actions" ref={setReviewActionsHost} />
            )}
            {!awaitingReview && (
              <div className="roam-sidebar-actions">
                {stopModelButton}
                {stopped &&
                  job.result?.failure?.code !== "input_image_rejected" && (
                    <button
                      type="button"
                      className="primary-button"
                      disabled={!!busy}
                      onClick={() =>
                        perform("continue", () =>
                          projects.continue(job.id, {
                            revision: job.updated_at,
                          }),
                        )
                      }
                    >
                      {busy === "continue"
                        ? t("tasks.resuming")
                        : t("tasks.resume")}
                    </button>
                  )}
                <button className="secondary-button" onClick={onProject}>
                  {t("roam.viewTask")} <ArrowUpRight size={15} />
                </button>
              </div>
            )}
          </WorkspaceSidebar>
        </div>
      ) : (
        <div className="roam-layout">
          <div className="roam-stage">
            <nav
              className="workspace-tabs roam-tabs"
              aria-label={t("roam.views")}
            >
              <button
                type="button"
                className={overview ? "active" : ""}
                aria-pressed={overview}
                disabled={!viewable}
                onClick={() => {
                  setComparison("");
                  setRoamView("overview");
                }}
              >
                <Layers size={15} /> {t("roam.overview")}
              </button>
              <button
                type="button"
                className={
                  !overview && !!white && !showingResult ? "active" : ""
                }
                aria-pressed={!overview && !!white && !showingResult}
                disabled={(!room || !!busy) && !white}
                onClick={() => {
                  setComparison("");
                  setRoamView("white");
                  if (!white) void prepare(room);
                }}
              >
                <Box size={15} /> {t("roam.interior")}
              </button>
              <button
                type="button"
                className={!overview && showingResult ? "active" : ""}
                aria-pressed={!overview && showingResult}
                title={
                  displayed?.image_url
                    ? t("roam.show")
                    : t("roam.generateFirst")
                }
                disabled={!displayed?.image_url}
                onClick={() => {
                  setComparison("");
                  setRoamView("room");
                }}
              >
                <Sparkles size={15} /> {t("roam.panoramas")}
              </button>
              <div className="roam-compare-tools">
                {overview &&
                  panoramaProject.current &&
                  comparePlanButton(t("roam.compareHome"))}
                {!overview && displayed?.view_url && displayed?.image_url && (
                  <ComparisonButton
                    label={t("roam.comparePanorama")}
                    active={comparePanorama}
                    onClick={() => {
                      setComparison(comparePanorama ? "" : "panorama");
                      setRoamView("room");
                    }}
                  >
                    {t("roam.compareWhite")}
                  </ComparisonButton>
                )}
              </div>
            </nav>
            {!overview && (progressText || roomErrorMessage) && (
              <p className="roam-stage-status" role="status">
                {displayApiError(roomErrorMessage, t) || progressText}
              </p>
            )}
            <div
              className="roam-preview-pair"
              data-compare={overview ? compareOverview : comparePanorama}
            >
              {overview && compareOverview && (
                <ReferencePlan src={job.source_url} />
              )}
              {!overview && comparePanorama && (
                <PanoramaView
                  src={displayed.view_url}
                  label={t("roam.reference")}
                  caption={t("roam.white")}
                  linkedViews={linkedPanoramas}
                  initialHeading={
                    heading == null ? undefined : (heading * Math.PI) / 180
                  }
                  initialPitch={(pitch * Math.PI) / 180}
                />
              )}
              {overview && panoramaProject.current ? (
                <WhiteModelOverview
                  project={panoramaProject.current}
                  onRoomChange={selectRoom}
                />
              ) : overview ? (
                <div className="roam-placeholder" role="status">
                  {roomError || t("roam.loadingWhite")}
                </div>
              ) : panorama ? (
                <PanoramaView
                  key={viewRoom?.id || historical?.id || roomId}
                  src={panorama}
                  initialHeading={
                    heading == null ? undefined : (heading * Math.PI) / 180
                  }
                  initialPitch={(pitch * Math.PI) / 180}
                  label={
                    showingResult
                      ? t("roam.panoramas")
                      : t("roam.whitePanorama")
                  }
                  smoothSeam={showingResult}
                  linkedViews={showingResult ? linkedPanoramas : undefined}
                  caption={
                    comparePanorama
                      ? t("roam.panoramas")
                      : showingResult
                        ? undefined
                        : t("roam.whiteCaption")
                  }
                  doors={doors}
                  onRoomChange={selectRoom}
                />
              ) : busy === "capture" || (!room && !roomError) ? (
                <div className="roam-placeholder roam-capture-progress">
                  <LoadingProgress
                    indeterminate
                    label={
                      busy === "capture"
                        ? t("roam.capture")
                        : t("roam.loadRoom")
                    }
                    detail={
                      busy === "capture" ? t("roam.capturing") : undefined
                    }
                  />
                </div>
              ) : (
                <div className="roam-placeholder">
                  <Compass size={40} />
                  <strong>
                    {room ? t("roam.preparePanorama") : t("roam.unavailable")}
                  </strong>
                  <p>{roomError || t("roam.choose")}</p>
                  {room && (
                    <button
                      className="secondary-button"
                      disabled={!!busy}
                      onClick={() => prepare(room)}
                    >
                      <Box size={16} /> {t("roam.viewWhite")}
                    </button>
                  )}
                </div>
              )}
            </div>
            <footer className="roam-viewbar">
              <span>
                <strong>
                  {overview ? t("roam.whole") : viewName || displayTitle}
                </strong>
                {overview && (
                  <small className="roam-pick-tip">{t("roam.enter")}</small>
                )}
                <small className="roam-gesture">
                  {overview ? t("workspace.rotate") : t("roam.look")}
                </small>
                {!overview && viewRoom && rooms.length > 1 && (
                  <select
                    className="roam-quick-room"
                    aria-label={t("roam.current")}
                    value={viewRoom.id}
                    onChange={(event) => selectRoom(event.target.value)}
                  >
                    {rooms.map((item) => (
                      <option key={item.id} value={item.id}>
                        {item.name}
                      </option>
                    ))}
                  </select>
                )}
              </span>
              {project.url &&
                (project.id === "sample" || job?.status === "succeeded") && (
                  <button
                    type="button"
                    className="secondary-button"
                    disabled={!!busy}
                    title={
                      project.id === "sample"
                        ? t("roam.sampleEdit")
                        : t("roam.editHint")
                    }
                    onClick={() =>
                      perform("edit", async (signal) => {
                        const target =
                          project.id === "sample"
                            ? await projects.copySample("roam")
                            : job;
                        if (!signal.aborted)
                          onEditLayout(target, viewRoom?.id || roomId, brief);
                      })
                    }
                  >
                    <PencilRuler size={15} />{" "}
                    {busy === "edit" ? t("roam.opening") : t("roam.edit")}
                  </button>
                )}
            </footer>
            {historical && !overview && (
              <div className="roam-version-bar">
                <span>
                  <History size={15} /> {t("roam.version")}{" "}
                  {historyDate(historical.created_at, i18n.language)}
                </span>
                <div>
                  <button
                    type="button"
                    onClick={() => restoreBrief(historical)}
                  >
                    {t("roam.reuse")}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setVersionId("");
                      setRoamView("room");
                    }}
                  >
                    {t("roam.latest")}
                  </button>
                </div>
              </div>
            )}
          </div>
          <WorkspaceSidebar
            label={t("roam.sidebar")}
            header={
              submitting || busy === "stop"
                ? progressPanel
                : pausePanel || progressPanel
            }
            className="roam-sidebar"
            compactToggle={t("roam.controls", { count: rooms.length })}
            compactExpanded={roomListOpen}
            onCompactChange={setRoomListOpen}
            toggleRef={roomListToggle}
          >
            <div className="roam-room-panel">
              <div className="room-panel-heading">
                <h2>{t("roam.rooms")}</h2>
                {rooms.length > 0 && (
                  <span>
                    {t("roam.panoramas")} {completed} / {rooms.length}
                  </span>
                )}
              </div>
              {rooms.length > 0 && (
                <div
                  className="roam-rooms"
                  ref={roomList}
                  role="group"
                  aria-label={t("roam.switchRoom")}
                >
                  {roomStates.map(
                    ({
                      room: item,
                      latest: record,
                      active,
                      ready: complete,
                      inherited,
                      outdated,
                    }) => {
                      const needsFurniture =
                        structureOnly && missingRooms.has(item.id) && !active;
                      const status = needsFurniture
                        ? "unfurnished"
                        : active?.status === "generating"
                          ? "generating"
                          : active?.status === "queued"
                            ? queuePause
                              ? "paused"
                              : "queued"
                            : record?.status === "failed"
                              ? "retry"
                              : complete
                                ? inherited
                                  ? "inherited"
                                  : "generated"
                                : outdated && !checkingHistory
                                  ? "outdated"
                                  : "white";
                      const label = t("roam." + status);
                      return (
                        <button
                          key={item.id}
                          type="button"
                          aria-label={`${item.name} · ${label}`}
                          aria-pressed={item.id === roomId}
                          onClick={() => selectRoom(item.id)}
                        >
                          <RoomIcon kind={item.kind} />
                          <span>{item.name}</span>
                          {status === "generated" ? (
                            <Check size={13} aria-hidden="true" />
                          ) : (
                            status !== "white" && (
                              <small data-status={status}>{label}</small>
                            )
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
                    disabled={
                      !project.url ||
                      checkingHistory ||
                      !!busy ||
                      !hasBrief ||
                      !historyLoaded
                    }
                    onClick={generateRemaining}
                  >
                    <Layers size={16} />{" "}
                    {checkingHistory
                      ? t("roam.checking")
                      : changedRooms.length
                        ? t("roam.affected")
                        : matchingCount
                          ? t("roam.remaining")
                          : completed
                            ? t("roam.restyle")
                            : t("roam.all")}{" "}
                    {t("utility.batchSize", { size: batchRooms.length })}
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
                {overview && roomErrorMessage && (
                  <p role="alert" className="roam-error">
                    {displayApiError(roomErrorMessage, t)}
                  </p>
                )}
                {historyError && (
                  <button
                    type="button"
                    className="text-button"
                    onClick={refresh}
                  >
                    {t("roam.retryHistory")}
                  </button>
                )}
                <p>{t("roam.disclosure")}</p>
              </form>
            </div>
          </WorkspaceSidebar>
        </div>
      )}
      {historyOpen && (
        <RoamHistory
          records={versions}
          projectId={project.id}
          projectTitle={displayTitle}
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
