import { useTranslation } from "react-i18next";
import { terminal, processing } from "../api.js";
import { jobStageLabel } from "../jobStages.js";
import { useEffect, useState } from "react";
import { useSmoothProgress } from "./LoadingProgress.jsx";
import { useProgressLifecycle } from "./useProgressLifecycle.js";

export default function TaskProgress({ job, compact = false }) {
  const { t } = useTranslation();
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (compact || !processing(job.status)) return;
    const timer = setInterval(() => setNow(Date.now()), 10000);
    return () => clearInterval(timer);
  }, [compact, job.status, job.id]);
  const silence = Math.max(
    0,
    Math.floor((now - Date.parse(job.updated_at)) / 1000),
  );
  const active = !terminal(job.status);
  const failed = !active && job.status !== "succeeded";
  const lifecycle = useProgressLifecycle({
    active,
    failed,
    operationKey: job.id,
    delay: 0,
  });
  const complete = job.status === "succeeded";
  const value = useSmoothProgress(
    complete ? 100 : Math.min(99, Math.max(0, job.progress || 0)),
    job.id,
    complete,
  );
  useEffect(() => {
    if (complete && value >= 100) lifecycle.settle();
  }, [complete, value, lifecycle.settle]);
  if (compact && !lifecycle.visible) return null;
  return (
    <div
      className={compact ? "task-card-progress" : "task-progress-display"}
      data-settled={compact && lifecycle.phase === "settled"}
    >
      {!compact && (
        <div className="task-progress-heading">
          <span>{jobStageLabel(job, t)}</span>
          <b title={t("tasks.progressHint")}>{Math.floor(value)}%</b>
        </div>
      )}
      <span
        className="progress-track"
        role="progressbar"
        aria-label={t("tasks.progress")}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.floor(value)}
      >
        <i style={{ width: `${value}%`, transition: "none" }} />
      </span>
      {compact && <small>{Math.floor(value)}%</small>}
      {!compact && ["queued", "running"].includes(job.status) && (
        <small className="field-note">
          {silence >= 30
            ? t("tasks.waiting", {
                time: t(silence >= 60 ? "tasks.minutes" : "tasks.seconds", {
                  minutes: Math.floor(silence / 60),
                  seconds: silence % 60,
                }),
              })
            : t("tasks.steps")}
        </small>
      )}
    </div>
  );
}
