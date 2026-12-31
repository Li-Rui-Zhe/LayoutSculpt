import { diagnosticList, displayApiError } from "../apiErrors.js";
import { eventMessage, jobWarnings, scaleNote } from "../i18n/jobEvents.js";
import { useTranslation } from "react-i18next";
import { InlineProgress } from "./LoadingProgress.jsx";
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { Check, PencilRuler } from "lucide-react";
import { api } from "../api.js";
import SourceOverlay from "./SourceOverlay.jsx";
import RetryDialog from "./RetryDialog.jsx";
import DoorLeafLines from "./DoorLeafLines.jsx";
import { toDraft, openingPoints } from "../editor/geometry.js";
import { isGlassBoundary } from "../editor/balcony.js";

export function StructurePlan({ layout }) {
  const { t } = useTranslation();
  const points = layout.outline;
  const x = Math.min(...points.map((p) => p.x)),
    y = Math.min(...points.map((p) => p.y));
  const width = Math.max(...points.map((p) => p.x)) - x,
    height = Math.max(...points.map((p) => p.y)) - y;
  const walls = new Map(layout.walls.map((wall) => [wall.id, wall]));
  return (
    <svg
      viewBox={`${x - 0.3} ${y - 0.3} ${width + 0.6} ${height + 0.6}`}
      role="img"
      aria-label={t("review.structure")}
    >
      <polygon
        points={points.map((p) => `${p.x},${p.y}`).join(" ")}
        fill="#f4f2eb"
      />
      {layout.rooms.map((room) => {
        const center = room.polygon.reduce(
          (s, p) => ({
            x: s.x + p.x / room.polygon.length,
            y: s.y + p.y / room.polygon.length,
          }),
          { x: 0, y: 0 },
        );
        return (
          <g key={room.id}>
            <polygon
              points={room.polygon.map((p) => `${p.x},${p.y}`).join(" ")}
              fill={room.kind === "balcony" ? "#d2e5dd" : "#e4dece"}
              stroke="#fff"
              strokeWidth=".025"
            />
            <text
              x={center.x}
              y={center.y}
              fontSize=".19"
              fill="#283c39"
              textAnchor="middle"
            >
              {room.name}
            </text>
          </g>
        );
      })}
      {layout.walls.map((w) => (
        <line
          key={w.id}
          x1={w.start.x}
          y1={w.start.y}
          x2={w.end.x}
          y2={w.end.y}
          stroke={
            isGlassBoundary(w)
              ? "#2382a0"
              : w.boundary_type === "parapet"
                ? "#728b7b"
                : "#314642"
          }
          strokeWidth={w.thickness}
          strokeLinecap="square"
        >
          <title>
            {w.id} · {t("review." + (w.boundary_type || "wall"))} ·{" "}
            {w.height.toFixed(2)} m
          </title>
        </line>
      ))}
      {layout.openings.map((opening, i) => {
        const wall = walls.get(opening.wall_id);
        if (!wall) return null;
        const [a, b] = openingPoints(opening, wall);
        return (
          <g key={i}>
            <title>{t("review." + opening.kind)}</title>
            <line
              x1={a.x}
              y1={a.y}
              x2={b.x}
              y2={b.y}
              stroke="#f4f2eb"
              strokeWidth={wall.thickness + 0.03}
            />
            <line
              x1={a.x}
              y1={a.y}
              x2={b.x}
              y2={b.y}
              stroke={
                opening.kind === "window"
                  ? "#2382a0"
                  : opening.kind === "passage"
                    ? "#ad2854"
                    : "#be863b"
              }
              strokeDasharray={
                opening.kind === "passage" ? ".09 .06" : undefined
              }
              strokeWidth=".045"
            />
            <DoorLeafLines
              opening={opening}
              wall={wall}
              stroke="#be863b"
              strokeWidth=".035"
            />
          </g>
        );
      })}
    </svg>
  );
}

export default function StructureReview({
  job,
  projects,
  onEdit,
  inRoam = false,
  actionsHost,
}) {
  const { t, i18n } = useTranslation();
  const separator = i18n.language === "zh" ? "；" : "; ";
  const checkpoint = job.result?.recognition_review;
  const [chosenView, setComparisonView] = useState(null);
  const [selectingModel, setSelectingModel] = useState(false);
  const review = job.result?.ai_review;
  const reviewText = review && (eventMessage(review, t) || review.summary);
  const showDifference =
    job.result?.source_alignment_url &&
    (["needs_review", "estimated"].includes(review?.status) ||
      checkpoint);
  const comparisonView =
    chosenView ?? (showDifference && !inRoam ? "overlay" : "side");
  const [data, setData] = useState(null),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [revision, setRevision] = useState(0);
  useEffect(() => {
    let alive = true;
    setComparisonView(null);
    setSelectingModel(false);
    api(`/jobs/${job.id}/artifacts/structure.json`)
      .then((value) => {
        if (alive) {
          setData(value);
          setError("");
        }
      })
      .catch((e) => {
        if (alive) setError(e);
      });
    return () => {
      alive = false;
    };
  }, [job.id, revision]);
  const confirm = async () => {
    if (!data || busy) return;
    setBusy(true);
    setError("");
    try {
      await projects.confirmStructure(job.id, {
        layout: toDraft(data).layout,
        reviewed: true,
        revision: job.result.revision,
      });
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };
  const cancel = async () => {
    if (busy) return;
    setBusy(true);
    try {
      await projects.cancel(job.id);
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };
  const editButton = (
    <button className="secondary-button" disabled={busy} onClick={onEdit}>
      <PencilRuler size={16} />
      {checkpoint ? t("review.editPlan") : t("review.edit")}
    </button>
  );
  const confirmButton = (
    <button
      className="primary-button"
      disabled={!data || busy || (checkpoint && !checkpoint.can_continue)}
      onClick={confirm}
    >
      <InlineProgress
        active={busy}
        failed={!!error}
        cancelled={job.status === "cancelled"}
        fallback={<Check size={16} />}
      />
      {inRoam
        ? t("review.confirmWhite")
        : checkpoint
          ? t("review.accept")
          : t("review.confirm")}
    </button>
  );
  const actions = (
    <div className="review-actions">
      {inRoam && (
        <>
          {confirmButton}
          {editButton}
        </>
      )}
      {!checkpoint && job.options?.recognition_mode !== "precise" && (
          <button
            className="secondary-button"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              setError("");
              try {
                await projects.retry(job.id, {
                  recognition_mode: "precise",
                  reidentify: true,
                });
              } catch (e) {
                setError(e);
              } finally {
                setBusy(false);
              }
            }}
          >
            {t("review.recheck")}
          </button>
        )}
      {(checkpoint || job.options?.recognition_mode === "precise") && (
        <button
          className="secondary-button"
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            setError("");
            try {
              await projects.retry(job.id, { reidentify: true });
            } catch (e) {
              setError(e);
            } finally {
              setBusy(false);
            }
          }}
        >
          {t("review.rescan")}
        </button>
      )}
      {showDifference && (
        <button
          type="button"
          className="secondary-button"
          disabled={busy}
          onClick={() => setSelectingModel(true)}
        >
          {t("review.otherModel")}
        </button>
      )}
      <button
        className="text-button review-cancel"
        disabled={busy}
        onClick={cancel}
      >
        {t("review.stop")}
      </button>
      {!inRoam && (
        <>
          {editButton}
          {confirmButton}
        </>
      )}
    </div>
  );
  return (
    <section
      className={`structure-review ${inRoam ? "roam-structure-review" : ""}`}
      aria-labelledby="structure-title"
    >
      <div className="review-heading">
        {!inRoam && <span className="eyebrow">{t("review.step")}</span>}
        <h2 id="structure-title">
          {checkpoint
            ? t("review.checkpoint")
            : inRoam
              ? t("review.heading")
              : t("review.confirmFirst")}
        </h2>
        <p>
          {inRoam ? t("review.tourHint") : t("review.once")}
          {comparisonView === "side" && (i18n.language === "en" ? " " : "")}
          {comparisonView === "side" && t("review.legend")}
        </p>
        {review?.status === "completed" && reviewText && (
          <p className="review-ai-summary">
            {t("review.ai", { summary: reviewText })}
          </p>
        )}
      </div>
      {checkpoint && (
        <div className="review-status-warning" role="status">
          <strong>{t("review.checkAttempts", { count: checkpoint.attempts.length })}</strong>
          <ol>
            {checkpoint.attempts.map((attempt) => (
              <li key={attempt.attempt}>
                {t("review.attempt", {
                  number: attempt.attempt,
                  issues: diagnosticList(attempt, "issues", t).join(separator),
                })}
              </li>
            ))}
          </ol>
          {checkpoint.candidate_attempt && (
            <p>{t("review.savedAttempt", { number: checkpoint.candidate_attempt })}</p>
          )}
          {!!checkpoint.adjustments.length && (
            <>
              <p>{t("review.changes")}</p>
              <ul>
                {diagnosticList(checkpoint, "adjustments", t).map((text, i) => (
                  <li key={i}>{text}</li>
                ))}
              </ul>
            </>
          )}
          {!checkpoint.can_continue && (
            <p>
              {t("review.blocked", {
                issues: diagnosticList(checkpoint, "blocking_issues", t).join(separator),
              })}
            </p>
          )}
        </div>
      )}
      {["timed_out", "incomplete", "needs_review", "estimated"].includes(
        review?.status,
      ) && (
        <div className="review-status-warning" role="status">
          <strong>
            {review?.status === "needs_review"
              ? t("review.differences")
              : review.status === "estimated"
                ? t("review.estimated")
                : t("review.incomplete")}
          </strong>
          <p>{reviewText}</p>
        </div>
      )}
      {data ? (
        <>
          {job.result?.source_alignment_url && (
            <div
              className="review-view-tabs"
              role="group"
              aria-label={t("review.mode")}
            >
              <button
                type="button"
                aria-pressed={comparisonView === "side"}
                onClick={() => setComparisonView("side")}
              >
                {t("review.side")}
              </button>
              <button
                type="button"
                aria-pressed={comparisonView === "overlay"}
                onClick={() => setComparisonView("overlay")}
              >
                {t("workspace.overlay")}
              </button>
            </div>
          )}
          <div className="structure-pair" hidden={comparisonView !== "side"}>
            <figure>
              <figcaption>{t("workspace.originalPlan")}</figcaption>
              <a
                href={job.source_url}
                target="_blank"
                rel="noreferrer"
                aria-label={t("review.zoom")}
              >
                <img src={job.source_url} alt={t("review.source")} />
              </a>
            </figure>
            <figure>
              <figcaption>
                {t("review.counts", {
                  rooms: data.rooms.length,
                  walls: data.walls.length,
                })}
              </figcaption>
              <StructurePlan layout={data} />
            </figure>
          </div>
          {comparisonView === "overlay" && (
            <SourceOverlay job={job} layout={data} />
          )}
          <div className="review-notes">
            {data.rooms.some((room) => room.kind === "balcony") && (
              <details open={!inRoam}>
                <summary>{t("review.balcony")}</summary>
                <p>
                  {data.rooms
                    .filter((room) => room.kind === "balcony")
                    .map(
                      (room) =>
                        `${room.name}${i18n.language === "zh" ? "：" : " · "}${t("review." + (room.balcony_type || "unknown"))}`,
                    )
                    .join(separator)}
                  {t("review.balconyHint")}
                </p>
                <ul>
                  {data.walls
                    .filter(
                      (wall) =>
                        wall.boundary_type && wall.boundary_type !== "wall",
                    )
                    .map((wall) => (
                      <li key={wall.id}>
                        {wall.id} · {t("review." + wall.boundary_type)} ·{" "}
                        {t("review.height")} {wall.height.toFixed(2)} m
                        {isGlassBoundary(wall) &&
                          t("review.sill", {
                            height: (wall.sill_height || 0).toFixed(2),
                          })}
                      </li>
                    ))}
                </ul>
              </details>
            )}
            <p>{scaleNote({ ...job.result, scale_note: data.scale_note }, t)}</p>
            {job.result.warnings?.length > 0 && (
              <details open={!inRoam}>
                <summary>
                  {t("review.warnings", { count: job.result.warnings.length })}
                </summary>
                <ul>
                  {jobWarnings(job.result, t, i18n.language).map((text, i) => (
                    <li key={i}>{text}</li>
                  ))}
                </ul>
              </details>
            )}
          </div>
          {!inRoam && <p className="field-note">{t("review.next")}</p>}
          {actionsHost
            ? createPortal(actions, actionsHost)
            : !inRoam && actions}
        </>
      ) : (
        !error && <p role="status">{t("review.reading")}</p>
      )}
      {error && (
        <div className="form-error" role="alert">
          {displayApiError(error, t)}
          <button
            className="text-button"
            onClick={() => setRevision((v) => v + 1)}
          >
            {t("review.reload")}
          </button>
        </div>
      )}
      {selectingModel && (
        <RetryDialog
          job={job}
          projects={projects}
          reidentify
          onClose={() => setSelectingModel(false)}
        />
      )}
    </section>
  );
}
