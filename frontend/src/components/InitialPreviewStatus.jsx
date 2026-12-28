import { Box, TriangleAlert } from "lucide-react";
import TaskProgress from "./TaskProgress.jsx";
import LayoutLensNotice from "./LayoutLensNotice.jsx";
import { generationError } from "../hooks/modelSelection.js";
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
  if (job.status === "succeeded") return null;
  const active = ["queued", "running"].includes(job.status);
  const stopped = ["failed", "cancelled"].includes(job.status);
  const live = active && !connectionError;
  const reviewing =
    job.result?.preview?.under_review &&
    !["规划家具布置", "完善家具方案", "构建三维模型"].includes(job.stage);
  return (
    <section
      className="initial-preview-status"
      aria-label="三维初稿生成状态"
      data-active={active && !connectionError}
    >
      <header>
        <strong role="status">
          {live ? <Box size={17} /> : <TriangleAlert size={15} />}
          {live
            ? reviewing
              ? "AI 正在复核墙体和门窗"
              : job.stage === "构建三维模型"
                ? "正在构建最终模型"
                : "正在布置家具并生成模型"
            : active
              ? "连接中断，正在同步进度"
              : "三维初稿 · 生成未完成"}
        </strong>
        <div>
          <button className="text-button" onClick={onTimeline}>
            查看进展
          </button>
          <button className="text-button" onClick={onSource}>
            对照原图
          </button>
        </div>
      </header>
      {active ? (
        <>
          <TaskProgress job={job} compact />
          <LayoutLensNotice events={events} />
          {connectionError && <p role="alert">{connectionError}</p>}
          <p className="initial-preview-help">
            {connectionError
              ? "当前初稿已保留，连接恢复后自动同步进展，请勿重复提交。"
              : "初稿尚未人工核对，可先旋转查看。生成完成后会自动更新，届时可编辑和导出。"}
          </p>
        </>
      ) : (
        <>
          <p className="initial-preview-event" role="status">
            {job.status === "cancelled"
              ? "生成已取消，已完成的空间初稿仍保留。"
              : generationError(job.error) ||
                "生成暂未完成，已完成的空间初稿仍保留。"}
          </p>
          {stopped && (
            <button
              className="secondary-button"
              disabled={busy || !!connectionError}
              onClick={onContinue}
            >
              {busy ? "正在继续…" : "继续生成"}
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
