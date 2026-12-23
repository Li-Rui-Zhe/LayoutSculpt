import TaskProgress from "./TaskProgress.jsx";
import LayoutLensNotice from "./LayoutLensNotice.jsx";
import { Check, TriangleAlert } from "lucide-react";
import { StatusBadge } from "./TaskRail.jsx";
import { generationError } from "../hooks/modelSelection.js";

function stagesFor(job) {
  if (job?.restructure_of)
    return [
      ["读取原图与现有结构", 5],
      ["复核墙体与门窗", 40],
      ["规划家具布置", 58],
      ["构建三维模型", 82],
      ["成果交付", 100],
    ];
  if (job?.refine_of)
    return [
      ["保留原户型结构", 5],
      ["重新规划家具", 58],
      ["构建三维模型", 82],
      ["成果交付", 100],
    ];
  if (job?.edited_of)
    return [
      ["读取人工设计", 5],
      ["生成三维版本", 82],
      ["成果交付", 100],
    ];
  return job?.rebuild_of
    ? [
        ["复用户型布局", 5],
        ["更新三维效果", 82],
        ["成果交付", 100],
      ]
    : [
        ["识别户型结构", 12],
        ...(job?.options.collaboration !== false ? [["复核空间关系", 40]] : []),
        ["规划家具布置", 58],
        ["构建三维模型", 82],
        ["成果交付", 100],
      ];
}
export function Pipeline({ job }) {
  const steps = stagesFor(job);
  return (
    <ol className="task-pipeline">
      {steps.map(([name, threshold], index) => {
        const reviewIncomplete =
          threshold === 40 &&
          ["timed_out", "incomplete"].includes(job?.result?.ai_review?.status);
        const done =
          job?.status === "succeeded" ||
          job?.progress >= (steps[index + 1]?.[1] ?? 100);
        const active = !done && job?.progress >= threshold;
        return (
          <li
            key={name}
            className={
              reviewIncomplete
                ? "review-incomplete"
                : done
                  ? "done"
                  : active
                    ? "current"
                    : ""
            }
          >
            <span className="pipeline-step-marker">
              {reviewIncomplete ? (
                <TriangleAlert size={13} />
              ) : done ? (
                <Check size={13} />
              ) : (
                String(index + 1).padStart(2, "0")
              )}
            </span>
            <b>
              {reviewIncomplete
                ? "AI 复核未完成"
                : threshold === 40 &&
                    job?.result?.ai_review?.status === "estimated"
                  ? "AI 已定稿，部分结构为估算"
                  : name}
            </b>
          </li>
        );
      })}
    </ol>
  );
}
export function Activity({ job, events }) {
  return (
    <section className="activity-page">
      <div className="section-heading">
        <h2>生成记录</h2>
        <StatusBadge status={job.status} />
      </div>
      <TaskProgress job={job} />
      <LayoutLensNotice events={events} />
      <Pipeline job={job} />
      <div className="activity-intro">
        <p>任务 #{job.id.slice(0, 8).toUpperCase()}</p>
      </div>
      <div className="activity-list" aria-live="polite">
        {events.length ? (
          events.map((event) => (
            <div key={event.id}>
              <span className="activity-dot" />
              <time>
                {new Date(event.created_at).toLocaleTimeString("zh-CN")}
              </time>
              <div>
                {event.agent && <b>{event.agent}</b>}
                <p>{generationError(event.message)}</p>
              </div>
            </div>
          ))
        ) : (
          <div className="muted">正在同步本任务的生成记录…</div>
        )}
      </div>
      {job.error && (
        <div className="form-error" role="alert">
          {generationError(job.error)}
        </div>
      )}
    </section>
  );
}
