import { useTranslation } from "react-i18next";
import { jobStageCode } from "../jobStages.js";
import { Box, TriangleAlert } from "lucide-react";
import TaskProgress from "./TaskProgress.jsx";
import LayoutLensNotice from "./LayoutLensNotice.jsx";
import { generationError } from "../apiErrors.js";
import "./initialPreviewStatus.css";

// 初稿可见不代表任务结束；状态来自任务本身，不以模型加载完成替代生成完成。
export default function InitialPreviewStatus({
  job,
  events = [],
  connectionError,
  busy,
  error,
  onContinue,
  onTimeline,
  onSource,
}) {
  const { t } = useTranslation();
  if (job.status === "succeeded") return null;
  const active = ["queued", "running"].includes(job.status);
  const stopped = ["failed", "cancelled"].includes(job.status);
  const live = active && !connectionError;
  const stage = jobStageCode(job);
  const reviewing =
    job.result?.preview?.under_review &&
    !["plan_furniture", "refine_furniture", "build_model"].includes(stage);
  return (
    <section
      className="initial-preview-status"
      aria-label={t("tasks.previewStatus")}
      data-active={active && !connectionError}
    >
      <header>
        <strong role="status">
          {live ? <Box size={17} /> : <TriangleAlert size={15} />}
          {live
            ? reviewing
              ? t("tasks.reviewing")
              : stage === "build_model"
                ? t("tasks.building")
                : t("tasks.furnishing")
            : active
              ? t("tasks.syncing")
              : t("tasks.unfinished")}
        </strong>
        <div>
          <button className="text-button" onClick={onTimeline}>
            {t("tasks.showProgress")}
          </button>
          <button className="text-button" onClick={onSource}>
            {t("tasks.compareSource")}
          </button>
        </div>
      </header>
      {active ? (
        <>
          <TaskProgress job={job} compact />
          <LayoutLensNotice events={events} />
          {connectionError && <p role="alert">{connectionError}</p>}
          <p className="initial-preview-help">
            {connectionError ? t("tasks.disconnected") : t("tasks.previewHint")}
          </p>
        </>
      ) : (
        <>
          <p className="initial-preview-event" role="status">
            {job.status === "cancelled"
              ? t("tasks.stopped")
              : generationError(job, t) || t("tasks.interrupted")}
          </p>
          {stopped && (
            <button
              className="secondary-button"
              disabled={busy || !!connectionError}
              onClick={onContinue}
            >
              {busy ? t("tasks.resuming") : t("tasks.resume")}
            </button>
          )}
          {error && (
            <p className="field-error" role="alert">
              {error}
            </p>
          )}
        </>
      )}
    </section>
  );
}
