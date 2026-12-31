import { useTranslation } from "react-i18next";
import { useLayoutEffect, useRef } from "react";
import { jobWarnings, scaleNote } from "../i18n/jobEvents.js";
import RoomIcon from "./RoomIcon.jsx";
import TaskProgress from "./TaskProgress.jsx";
import EnvironmentPicker from "./EnvironmentPicker.jsx";
import {
  Box,
  Plus,
  Check,
  ArrowUpRight,
  RotateCcw,
  Square,
  SlidersHorizontal,
  Upload,
  ArrowRight,
  PencilRuler,
} from "lucide-react";
import { MaterialDock } from "./Materials.jsx";
import { initialStudio } from "../hooks/useStudio.js";
import { effortLabel } from "../hooks/useModels.js";
import { showcase } from "../catalog.js";
import { terminal } from "../api.js";
import { usesWhiteModel } from "../projects.js";
import { StatusBadge } from "./TaskRail.jsx";
import { Pipeline } from "./TaskActivity.jsx";

export function RoomPanel({
  id,
  rooms,
  roomView,
  roomIsolated,
  setRoomIsolated,
  loading,
  setNotice,
  viewer,
  selectRoom,
}) {
  const { t } = useTranslation();
  return (
    <section className="model-room-panel" aria-label={t("panels.rooms")}>
      <div className="room-panel-heading">
        <h2>{t("roam.rooms")}</h2>
        {rooms.length > 0 && (
          <span>{t("panels.count", { count: rooms.length })}</span>
        )}
      </div>
      {rooms.length > 0 ? (
        <>
          <div
            className="room-views"
            role="radiogroup"
            aria-label={t("panels.locate")}
          >
            {[{ id: "", kind: "all", name: t("panels.allRooms") }, ...rooms].map((room) => (
              <label key={room.id} className="room-view-option">
                <RoomIcon kind={room.kind} />
                <span>{room.name}</span>
                <input
                  type="radio"
                  name={`room-view-${id}`}
                  value={room.id}
                  checked={roomView === room.id}
                  onChange={() => selectRoom(room.id)}
                />
              </label>
            ))}
          </div>
          <button
            hidden={!roomView}
            disabled={loading}
            aria-pressed={roomIsolated}
            onClick={() => {
              if (viewer.current?.isolateRoom(roomIsolated ? null : roomView))
                setRoomIsolated(!roomIsolated);
              else setNotice({ localKey: "panels.noBounds" });
            }}
          >
            {roomIsolated ? t("panels.exit") : t("panels.isolate")}
          </button>
        </>
      ) : (
        <p>{loading ? t("panels.reading") : t("panels.noRooms")}</p>
      )}
    </section>
  );
}

export function OverviewPanel({
  active,
  job,
  projects,
  onCreate,
  imported,
  hasModel,
  setTab,
  setPanel,
  setInspectorOpen,
  mobile,
  busy,
  setBusy,
  setActionError,
  setImproving,
}) {
  const { t } = useTranslation();
  const sample = !job && !imported;
  const currentResult = job?.result;
  const copying = useRef(false);
  useLayoutEffect(() => {
    // 切换项目、导入本地模型或离开工作区后，副本仍保留在任务列表。
    return () => {
      copying.current = false;
    };
  }, [active, sample]);
  return (
    <div className="overview-panel">
      <div className="overview-heading">
        <span className="eyebrow">{t("panels.plan")}</span>
        <h2>{job || imported ? t("panels.yourPlan") : t("panels.start")}</h2>
        <p>
          {imported
            ? imported.name
            : job
              ? t("panels.complete")
              : t("panels.explore")}
        </p>
      </div>
      {job?.source_url ? (
        <button
          className="source-preview"
          aria-label={t("panels.viewOriginal")}
          onClick={() => {
            setTab("source");
            if (mobile) setInspectorOpen(false);
          }}
        >
          <img src={job.source_url} alt={t("panels.original")} />
          <span>
            {t("panels.compare")} <ArrowUpRight size={14} />
          </span>
        </button>
      ) : (
        sample && (
          <div className="sample-overview">
            <span className="sample-eyebrow">{t("panels.showcase")}</span>
            <h3>{t("shell.showcase").split(" · ")[0]}</h3>
            <p>{t("panels.light")}</p>
            <div className="sample-palette" aria-label={t("panels.palette")}>
              <i style={{ background: "#e9e1ce" }} />
              <i style={{ background: "#79583e" }} />
              <i style={{ background: "#87947a" }} />
              <span>{t("panels.mood")}</span>
            </div>
            <div className="sample-features">
              <span>{t("panels.island")}</span>
              <span>{t("panels.living")}</span>
              <span>{t("panels.study")}</span>
              <span>{t("panels.patio")}</span>
            </div>
          </div>
        )
      )}
      <div className="overview-actions">
        {!job && (
          <button className="primary-button full-width" onClick={onCreate}>
            <Plus size={16} />
            {t("panels.create")}
          </button>
        )}
        {sample && (
          <button
            className="secondary-button full-width"
            disabled={busy}
            onClick={async () => {
              if (copying.current) return;
              copying.current = true;
              setBusy(true);
              setActionError("");
              try {
                const value = await projects.copySample();
                if (copying.current) projects.select(value);
              } catch (e) {
                if (copying.current) setActionError(e);
              } finally {
                copying.current = false;
                setBusy(false);
              }
            }}
          >
            {busy ? t("panels.copying") : t("panels.copy")}
          </button>
        )}
        <button
          className="secondary-button full-width"
          onClick={() => {
            setTab("design");
            setPanel("design");
          }}
          disabled={!hasModel}
        >
          <SlidersHorizontal size={16} />
          {t("panels.appearance")}
        </button>
        {job?.status === "succeeded" && (
          <button
            className="text-button full-width"
            disabled={busy}
            onClick={() => setImproving(true)}
          >
            {t("panels.improve")} <ArrowRight size={14} />
          </button>
        )}
      </div>
      <SpaceStats job={job} imported={imported} overview />
      {sample && <p className="overview-count-note">{t("panels.layout")}</p>}
      {currentResult && (
        <div className="overview-verification">
          <h3>{t("panels.check")}</h3>
          <p>
            <span
              className={`review-dot ${currentResult.consistency?.source_reviewed ? "verified" : "pending"}`}
            />
            {currentResult.consistency?.source_kind === "authored_sample"
              ? t("panels.authored")
              : currentResult.consistency?.source_reviewed
                ? t("panels.reviewed")
                : t("panels.unreviewed")}
          </p>
          <p>
            <span
              className={`review-dot ${currentResult.consistency?.geometry_verified ? "verified" : "pending"}`}
            />
            {currentResult.consistency?.geometry_verified
              ? t("panels.geometry")
              : t("panels.pending")}
          </p>
          {!!currentResult.quality?.issues?.length && (
            <button className="text-button" onClick={() => setPanel("task")}>
              {t("panels.issues", {
                count: currentResult.quality.issues.length,
              })}{" "}
              <ArrowRight size={13} />
            </button>
          )}
        </div>
      )}
      <p className="overview-footnote">
        {job
          ? t("panels.saved")
          : imported
            ? t("panels.local")
            : t("panels.explorable")}
      </p>
    </div>
  );
}

export function AppearancePanel({
  job,
  imported,
  onImportModel,
  id,
  rooms,
  setFloorRequest,
  hasModel,
  setTab,
  thumbs,
  settings,
  reset,
  selectMaterial,
  studio,
}) {
  const { t } = useTranslation();
  const { state, update } = studio;
  const currentResult = job?.result;
  return (
    <>
      {hasModel && (
        <div className="inspector-section inspector-materials">
          <div className="section-heading">
            <h2>{t("create.finishes")}</h2>
          </div>
          <MaterialDock
            state={state}
            onSelect={selectMaterial}
            onCategory={(category) => update({ category })}
            rooms={rooms}
            onRoom={(floorTarget) => update({ floorTarget })}
            onSaveFloors={
              job?.status === "succeeded"
                ? () => {
                    setFloorRequest({
                      id: crypto.randomUUID(),
                      state: structuredClone(state),
                    });
                    setTab("edit");
                  }
                : null
            }
          />
        </div>
      )}
      <div className="inspector-section">
        <div className="section-heading">
          <h2>{t("panels.overview")}</h2>
          <Box size={14} />
        </div>
        <SpaceStats job={job} imported={imported} />
      </div>
      {!hasModel ? (
        <div className="inspector-section muted">{t("panels.after")}</div>
      ) : (
        <>
          {currentResult?.quality && (
            <div className="inspector-section">
              <div className="section-heading">
                <h2>{t("delivery.checks")}</h2>
                <Check size={14} />
              </div>
              <p className="verification-state">
                {currentResult.consistency?.source_kind === "authored_sample"
                  ? t("panels.authored")
                  : currentResult.consistency?.source_reviewed
                    ? t("panels.reviewed")
                    : t("panels.needsReview")}{" "}
                ·{" "}
                {currentResult.consistency?.geometry_verified
                  ? t("panels.verified")
                  : t("panels.unverified")}
              </p>
              <p className="field-note">
                {t("panels.furniture", {
                  count: currentResult.quality.furniture_count,
                })}{" "}
                {currentResult.quality.decorative_light_count != null
                  ? t("panels.lighting", {
                      fixtures: currentResult.quality.editable_light_count,
                      decorative: currentResult.quality.decorative_light_count,
                    })
                  : t("panels.lights", {
                      count: currentResult.quality.light_count,
                    })}
              </p>
              <p className="field-note">
                {currentResult.quality.issues.length
                  ? t("panels.problem", {
                      count: currentResult.quality.issues.length,
                    })
                  : t("panels.good")}
              </p>
            </div>
          )}
          <div className="inspector-section">
            <div className="section-heading">
              <h2>{t("panels.environment")}</h2>
            </div>
            <EnvironmentPicker
              inline
              value={state.preset}
              thumbnails={thumbs}
              onChange={(preset) => update({ preset })}
            />
            {state.preset === "night" && (
              <p className="field-note">
                {id === "sample" ? t("panels.night") : t("panels.nightHint")}
              </p>
            )}
            <div className="slider-heading">
              <label htmlFor="daylight">{t("panels.ambient")}</label>
              <b>{state.daylight}%</b>
            </div>
            <input
              id="daylight"
              type="range"
              min="0"
              max="100"
              value={state.daylight}
              onChange={(e) => update({ daylight: Number(e.target.value) })}
            />
          </div>
          <div className="inspector-section">
            <div className="section-heading">
              <h2>{t("panels.display")}</h2>
              <SlidersHorizontal size={14} />
            </div>
            {[
              ["shadows", t("panels.shadows")],
              ["rotate", t("panels.rotate")],
              ["grid", t("panels.grid")],
            ].map(([key, label]) => (
              <label className="toggle-row" key={key}>
                {label}
                <input
                  type="checkbox"
                  role="switch"
                  checked={settings[key]}
                  onChange={(e) =>
                    update({
                      settings: {
                        ...settings,
                        [key]: e.target.checked,
                      },
                    })
                  }
                />
              </label>
            ))}
            <button
              className="text-button reset-appearance"
              onClick={() => {
                update(structuredClone(initialStudio));
                reset();
              }}
            >
              <RotateCcw size={12} />
              {t("panels.reset")}
            </button>
          </div>
          {!job && (
            <div className="inspector-section">
              <button
                className="secondary-button full-width"
                onClick={onImportModel}
              >
                <Upload size={14} />
                {t("create.glb")}
              </button>
              <p className="field-note">{t("panels.importHint")}</p>
            </div>
          )}
        </>
      )}
    </>
  );
}

function SpaceStats({ job, imported, overview = false }) {
  const { t } = useTranslation();
  const sample = !job && !imported;
  const stats = sample ? showcase : job?.result;
  return (
    <div className={overview ? "overview-stats" : "space-stats"}>
      <div>
        <strong>
          {stats?.area ?? "—"}
          <small>㎡</small>
        </strong>
        <span>{overview ? t("panels.area") : t("panels.outlineArea")}</span>
      </div>
      <div>
        <strong>{stats?.room_count ?? "—"}</strong>
        <span>
          {sample
            ? t("panels.zones")
            : overview
              ? t("panels.spaces")
              : t("panels.identified")}
        </span>
      </div>
    </div>
  );
}
export function TaskPanel({
  job,
  projects,
  onCreate,
  parentId,
  hasModel,
  tab,
  setActionError,
  initialModel,
}) {
  const { t, i18n } = useTranslation();
  return (
    <>
      {job ? (
        <>
          {tab !== "activity" && (
            <div className="inspector-section">
              <div className="section-heading">
                <h2>{t("panels.status")}</h2>
                <StatusBadge status={job.status} />
              </div>
              {!(
                tab === "design" &&
                !hasModel &&
                !initialModel &&
                !terminal(job.status)
              ) && <TaskProgress job={job} />}
              <Pipeline job={job} />
            </div>
          )}
          <div className="inspector-section">
            <div className="section-heading">
              <h2>{t("panels.parameters")}</h2>
              <span>{t("panels.snapshot")}</span>
            </div>
            <dl className="task-parameters">
              <dt>{t("roam.build")}</dt>
              <dd>
                {job.result?.model || job.options.model || t("panels.default")}
              </dd>
              <dt>{t("create.effort")}</dt>
              <dd>
                {effortLabel(
                  job.result?.reasoning_effort || job.options.reasoning_effort,
                )}
              </dd>
              <dt>{t("create.style")}</dt>
              <dd>
                {
                  {
                    natural: t("create.natural"),
                    cream: t("create.cream"),
                    modern: t("create.modern"),
                    custom: t("create.custom"),
                  }[job.options.style]
                }
                {job.options.style === "custom" && (
                  <p className="field-note">{job.options.style_description}</p>
                )}
              </dd>
              <dt>{t("panels.review")}</dt>
              <dd>
                {job.options.collaboration
                  ? t("panels.enabled")
                  : t("panels.disabled")}
              </dd>
              <dt>{t("panels.furnishing")}</dt>
              <dd>
                {usesWhiteModel(job)
                  ? t("panels.white")
                  : { basic: t("panels.basic"), library: t("panels.library") }[
                      job.result?.furniture?.mode || job.options.furniture_mode
                    ] || t("panels.unspecified")}
              </dd>
            </dl>
            {job.options.notes && (
              <div className="task-notes">
                <b>{t("create.brief")}</b>
                <p>{job.options.notes}</p>
              </div>
            )}
            {parentId && (
              <button
                className="text-button"
                onClick={async () => {
                  const parent = projects.jobs.find((j) => j.id === parentId);
                  if (parent) projects.select(parent);
                  else setActionError({ localKey: "panels.missing" });
                }}
              >
                {t("panels.parent", { id: parentId.slice(0, 6) })}{" "}
                <ArrowUpRight size={12} />
              </button>
            )}
          </div>
          {job.result && (
            <div className="inspector-section">
              <h2>{t("panels.notes")}</h2>
              <p className="field-note">{scaleNote(job.result, t)}</p>
              {job.result.warnings?.length > 0 && (
                <details>
                  <summary>
                    {t("panels.warnings", {
                      count: job.result.warnings.length,
                    })}
                  </summary>
                  <ul>
                    {jobWarnings(job.result, t, i18n.language).map((text, i) => (
                      <li key={i}>{text}</li>
                    ))}
                  </ul>
                </details>
              )}
            </div>
          )}
        </>
      ) : (
        <div className="inspector-section">
          <h2>{t("panels.first")}</h2>
          <p className="field-note">{t("panels.upload")}</p>
          <button className="primary-button full-width" onClick={onCreate}>
            <Plus size={14} />
            {t("panels.startTask")}
          </button>
        </div>
      )}
    </>
  );
}

export function TaskRecovery({
  job,
  onConnections,
  busy,
  actionError,
  setRetrying,
  action,
}) {
  const { t } = useTranslation();
  return (
    <div className="inspector-footer">
      {job.can_review_recognition && (
        <button
          className="primary-button full-width"
          disabled={busy}
          onClick={() => action("reviewRecognition")}
        >
          {t("panels.viewPlan")}
        </button>
      )}
      {job.can_recover_structure && (
        <>
          <p className="field-note">{t("panels.resumeHint")}</p>
          <button
            className="secondary-button full-width"
            disabled={busy}
            onClick={() => action("retry", { reuse_structure: true })}
          >
            <PencilRuler size={14} />
            {job.options.review_mode === "preview"
              ? t("panels.resume")
              : t("panels.reviewAgain")}
          </button>
        </>
      )}
      {actionError && (
        <p className="field-error" role="alert">
          {actionError}
        </p>
      )}
      {job.result?.failure?.code === "input_image_rejected" ? (
        <p className="field-note">{t("panels.replace")}</p>
      ) : !terminal(job.status) ? (
        <button
          className="secondary-button full-width"
          disabled={busy}
          onClick={() => action("cancel")}
        >
          <Square size={13} />
          {t("panels.cancel")}
        </button>
      ) : (
        <>
          {["authentication", "quota_exceeded"].includes(
            job.result?.failure?.code,
          ) && (
            <button
              className="secondary-button full-width"
              onClick={onConnections}
            >
              {t("panels.connection")}
            </button>
          )}
          <button
            className="primary-button full-width"
            disabled={busy}
            onClick={() => action("continue", { revision: job.updated_at })}
          >
            <RotateCcw size={14} />
            {busy ? t("tasks.resuming") : t("tasks.resume")}
          </button>
          <p className="field-note">{t("panels.settings")}</p>
          <button
            className="text-button full-width"
            disabled={busy}
            onClick={() => setRetrying(true)}
          >
            {t("panels.retry")}
          </button>
        </>
      )}
      <small>{t("panels.independent")}</small>
    </div>
  );
}
