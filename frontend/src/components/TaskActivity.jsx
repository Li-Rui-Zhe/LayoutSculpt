import { useTranslation } from "react-i18next";
import { eventAgent, eventMessage } from "../i18n/jobEvents.js";
import TaskProgress from "./TaskProgress.jsx";
import LayoutLensNotice from "./LayoutLensNotice.jsx";
import { Check, TriangleAlert } from "lucide-react";
import { StatusBadge } from "./TaskRail.jsx";
import { generationError } from "../apiErrors.js";

function stagesFor(job, t) {
  const delivery = [t("tasks.deliver"), 100];
  const build = [t("stage.build_model"), 82];
  const plan = [t("stage.plan_furniture"), 58];
  switch (job?.operation) {
    case "edit":
      return [[t("tasks.readDesign"), 5], [t("tasks.create3d"), 82], delivery];
    case "import":
    case "rebuild":
      return [[t("tasks.reuse"), 5], [t("tasks.update"), 82], delivery];
    case "refine":
      return [
        [t("tasks.keepStructure"), 5],
        [t("tasks.replan"), 58],
        build,
        delivery,
      ];
    case "restructure":
      return [
        [t("tasks.readSource"), 5],
        [t("tasks.checkWalls"), 40],
        plan,
        build,
        delivery,
      ];
    case "recover":
      return [[t("tasks.keepStructure"), 5], plan, build, delivery];
    default:
      return [
        [t("stage.recognize_structure"), 12],
        ...(job?.options.collaboration !== false
          ? [[t("stage.review_spaces"), 40]]
          : []),
        plan,
        build,
        delivery,
      ];
  }
}

export function Pipeline({ job }) {
  const { t } = useTranslation();
  const steps = stagesFor(job, t);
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
            key={threshold}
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
                ? t("tasks.reviewIncomplete")
                : threshold === 40 &&
                    job?.result?.ai_review?.status === "estimated"
                  ? t("tasks.estimated")
                  : name}
            </b>
          </li>
        );
      })}
    </ol>
  );
}
export function Activity({ job, events }) {
  const { t, i18n } = useTranslation();
  return (
    <section className="activity-page">
      <div className="section-heading">
        <h2>{t("tasks.activity")}</h2>
        <StatusBadge status={job.status} />
      </div>
      <TaskProgress job={job} />
      <LayoutLensNotice events={events} />
      <Pipeline job={job} />
      <div className="activity-intro">
        <p>{t("tasks.taskId", { id: job.id.slice(0, 8).toUpperCase() })}</p>
      </div>
      <div className="activity-list" aria-live="polite">
        {events.length ? (
          events.map((event) => (
            <div key={event.id}>
              <span className="activity-dot" />
              <time>
                {new Date(event.created_at).toLocaleTimeString(i18n.language)}
              </time>
              <div>
                {(event.agent_code || event.agent) && (
                  <b>{eventAgent(event, t)}</b>
                )}
                <p>{eventMessage(event, t)}</p>
              </div>
            </div>
          ))
        ) : (
          <div className="muted">{t("tasks.syncHistory")}</div>
        )}
      </div>
      {job.error && (
        <div className="form-error" role="alert">
          {generationError(job, t)}
        </div>
      )}
    </section>
  );
}
