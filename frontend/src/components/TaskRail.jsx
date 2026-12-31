import { limitText, searchKey } from "../text.js";
import { displayApiError } from "../apiErrors.js";
import { useTranslation } from "react-i18next";
import { jobStageLabel } from "../jobStages.js";
import { messages } from "../i18n/index.js";
import TaskProgress from "./TaskProgress.jsx";
import VersionCompare from "./VersionCompare.jsx";
import Modal from "./Modal.jsx";
import { useEffect, useRef, useState } from "react";
import {
  Search,
  X,
  Box,
  Check,
  ChevronRight,
  Clock3,
  AlertCircle,
  FolderOpen,
} from "lucide-react";
import { terminal } from "../api.js";
import { taskMode } from "../projects.js";

const versionLabels = {
  edit: "tasks.edited",
  restructure: "tasks.restructured",
  refine: "tasks.refined",
  rebuild: "tasks.rebuilt",
  reidentify: "tasks.reidentified",
  recover: "tasks.recovered",
  import: "tasks.imported",
};

export function StatusBadge({ status }) {
  const { t } = useTranslation();
  const icons = {
    queued: Clock3,
    running: Box,
    awaiting_review: AlertCircle,
    succeeded: Check,
    failed: AlertCircle,
    cancelled: Clock3,
  };
  const Icon = Object.hasOwn(icons, status) ? icons[status] : Box;
  return (
    <span className={`status-badge ${status}`}>
      <Icon size={11} aria-hidden="true" />
      {Object.hasOwn(icons, status) ? t("tasks." + status) : t("tasks.sample")}
    </span>
  );
}

export default function TaskRail({
  projects,
  creating,
  open,
  onClose,
  onSelect,
  sampleActive,
  onOpenSample,
}) {
  const { t, i18n } = useTranslation();
  const modeLabels = {
    model: t("tasks.model"),
    roam: t("tasks.roam"),
    unknown: t("tasks.unknown"),
  };
  const [comparing, setComparing] = useState(null);
  const [editing, setEditing] = useState(null);
  const [name, setName] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [groupId, setGroupId] = useState("all");
  const [query, setQuery] = useState("");
  const [mode, setMode] = useState("all");
  const [filter, setFilter] = useState("all");
  const closeButton = useRef(null);
  useEffect(() => {
    if (open) closeButton.current?.focus({ preventScroll: true });
  }, [open]);
  const search = searchKey(query);
  const filtered =
    !!search || mode !== "all" || groupId !== "all" || filter !== "all";
  const matchingJobs = projects.jobs.filter((job) => {
    if (groupId !== "all" && job.projectId !== groupId) return false;
    if (mode !== "all" && taskMode(job) !== mode) return false;
    if (!search) return true;
    const text = [
      job.name,
      job.result?.title,
      job.id,
      ...Object.values(messages.tasks[taskMode(job)]),
    ];
    return searchKey(text.join(" ")).includes(search);
  });
  const currentJobs = matchingJobs.filter((job) => !job.archived);
  const jobs = {
    all: currentJobs,
    active: currentJobs.filter((job) => !terminal(job.status)),
    done: currentJobs.filter((job) => job.status === "succeeded"),
    failed: currentJobs.filter((job) => job.status === "failed"),
    archived: matchingJobs.filter((job) => job.archived),
  };
  return (
    <aside
      className={`task-rail ${open ? "open" : ""}`}
      id="task-drawer"
      hidden={!open}
      aria-label={t("tasks.rail")}
    >
      {comparing && (
        <VersionCompare
          job={comparing}
          versions={
            projects.groups.find((g) => g.id === comparing.projectId)
              ?.versions || []
          }
          onClose={() => setComparing(null)}
          onRestore={(document) =>
            projects.edit(comparing.id, document, { selectResult: false })
          }
          onRestored={onSelect}
        />
      )}
      <div className="rail-top">
        <div className="rail-title">
          <FolderOpen size={18} aria-hidden="true" />
          <h2>{t("shell.projects")}</h2>
          <span>
            {projects.jobs
              .filter((job) => !job.archived)
              .length.toString()
              .padStart(2, "0")}
          </span>
          <button
            ref={closeButton}
            type="button"
            onClick={onClose}
            aria-label={t("tasks.close")}
          >
            <X size={18} aria-hidden="true" />
          </button>
        </div>
        <div
          className="task-mode-tabs"
          role="group"
          aria-label={t("tasks.type")}
        >
          {Object.entries({ all: t("tasks.all"), ...modeLabels }).map(
            ([id, label]) => (
              <button
                key={id}
                type="button"
                aria-pressed={mode === id}
                onClick={() => setMode(id)}
              >
                {label}
              </button>
            ),
          )}
        </div>
        <label className="task-search">
          <Search size={14} />
          <input
            type="search"
            aria-label={t("tasks.search")}
            placeholder={
              projects.hasMoreHistory
                ? t("tasks.searchLoaded")
                : t("tasks.searchHint")
            }
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </label>
        <div className="task-filters" aria-label={t("tasks.filters")}>
          {[
            ["all", t("tasks.all")],
            ["active", t("tasks.active")],
            ["done", t("tasks.succeeded")],
            ["failed", t("tasks.failed")],
            ["archived", t("tasks.archived")],
          ].map(([id, label]) => (
            <button
              key={id}
              aria-pressed={filter === id}
              className={filter === id ? "active" : ""}
              onClick={() => setFilter(id)}
            >
              {label}
              <span>{jobs[id].length}</span>
            </button>
          ))}
        </div>
      </div>
      <label className="project-group-select">
        {t("tasks.group")}
        <select
          aria-label={t("tasks.group")}
          value={groupId}
          onChange={(e) => setGroupId(e.target.value)}
        >
          <option value="all">{t("tasks.allProjects")}</option>
          {projects.groups.map((g) => (
            <option key={g.id} value={g.id}>
              {g.name} · {t("tasks.versions", { count: g.versions.length })}
            </option>
          ))}
        </select>
      </label>
      {groupId !== "all" && (
        <div className="project-version-actions">
          <button
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              setError("");
              try {
                await projects.archiveProject(groupId, filter !== "archived");
              } catch (e) {
                setError(e);
              } finally {
                setBusy(false);
              }
            }}
          >
            {filter === "archived"
              ? t("tasks.restoreProject")
              : t("tasks.archiveProject")}
          </button>
        </div>
      )}
      <div className="task-list">
        {projects.hasMoreHistory && (
          <p className="field-note">{t("tasks.recentHint")}</p>
        )}
        {jobs[filter].map((job) => (
          <div key={job.id} className="project-version-row">
            <button
              className={`task-card ${!creating && projects.selectedId === job.id ? "selected" : ""}`}
              aria-pressed={!creating && projects.selectedId === job.id}
              onClick={() => onSelect(job)}
            >
              <div className="task-card-top">
                <span className="task-number">
                  {projects.hasMoreHistory
                    ? t("tasks.version")
                    : `V${job.version}`}{" "}
                  · #{job.id.slice(0, 6).toUpperCase()}
                </span>
                <span
                  className="task-type"
                  data-mode={taskMode(job)}
                  title={t("tasks.taskType")}
                >
                  {modeLabels[taskMode(job)]}
                </span>
                <StatusBadge status={job.status} />
              </div>
              <div className="task-card-body">
                <img src={job.source_url} alt="" loading="lazy" />
                <div>
                  <h3>{job.name.replace(/\.(png|jpe?g|webp)$/i, "")}</h3>
                  <p>
                    {job.status === "awaiting_review"
                      ? t("tasks.review")
                      : Object.hasOwn(versionLabels, job.operation)
                        ? t(versionLabels[job.operation])
                        : job.result?.title || jobStageLabel(job, t)}
                  </p>
                  <time>
                    {new Date(job.created_at).toLocaleString(i18n.language, {
                      month: "2-digit",
                      day: "2-digit",
                      hour: "2-digit",
                      minute: "2-digit",
                    })}
                  </time>
                </div>
              </div>
              {(creating || projects.selectedId !== job.id) && (
                <TaskProgress job={job} compact />
              )}
            </button>
            <details className="task-more">
              <summary aria-label={t("tasks.actionsFor", { name: job.name })}>
                {t("tasks.versionActions")}
              </summary>
              <div className="project-version-actions">
                <label>
                  {t("tasks.taskType")}
                  <select
                    aria-label={t("tasks.typeFor", { name: job.name })}
                    value={taskMode(job)}
                    disabled={busy}
                    onChange={async (event) => {
                      const creation_mode = event.target.value;
                      setError("");
                      setBusy(true);
                      try {
                        await projects.changeMetadata(job.id, {
                          creation_mode,
                        });
                      } catch (e) {
                        setError(e);
                      } finally {
                        setBusy(false);
                      }
                    }}
                  >
                    {taskMode(job) === "unknown" && (
                      <option value="unknown" disabled>
                        {t("tasks.unknown")}
                      </option>
                    )}
                    <option value="model">{t("tasks.model")}</option>
                    <option value="roam">{t("tasks.roam")}</option>
                  </select>
                </label>
                {job.status === "succeeded" && (
                  <button onClick={() => setComparing(job)}>
                    {t("tasks.compare")}
                  </button>
                )}
                <button
                  disabled={busy}
                  onClick={() => {
                    setEditing(job);
                    setName(job.name);
                    setError("");
                  }}
                >
                  {t("tasks.rename")}
                </button>
                <button
                  disabled={busy || !terminal(job.status)}
                  onClick={async () => {
                    setBusy(true);
                    setError("");
                    try {
                      await projects.changeMetadata(job.id, {
                        archived: !job.archived,
                      });
                    } catch (e) {
                      setError(e);
                    } finally {
                      setBusy(false);
                    }
                  }}
                >
                  {job.archived ? t("tasks.restore") : t("tasks.archive")}
                </button>
              </div>
            </details>
          </div>
        ))}
        {projects.hasMoreHistory && (
          <button
            className="secondary-button"
            disabled={projects.historyLoading}
            onClick={projects.loadMore}
          >
            {projects.historyLoading ? t("tasks.loading") : t("tasks.loadMore")}
          </button>
        )}
        {!jobs[filter].length && (
          <div className="rail-empty">
            <FolderOpen size={27} />
            <p role="status">
              {projects.loading
                ? t("tasks.reading")
                : filtered
                  ? t("tasks.noMatches")
                  : t("tasks.empty")}
            </p>
            {filtered && !projects.loading && (
              <button
                type="button"
                className="secondary-button"
                onClick={() => {
                  setQuery("");
                  setMode("all");
                  setFilter("all");
                  setGroupId("all");
                }}
              >
                {t("tasks.clear")}
              </button>
            )}
          </div>
        )}
      </div>
      {error && !editing && (
        <p role="alert" className="form-error">
          {displayApiError(error, t)}
        </p>
      )}
      {editing && (
        <Modal
          title={t("tasks.renameVersion")}
          className="workspace-help version-rename"
          onClose={() => {
            if (busy) return;
            setEditing(null);
            setError("");
          }}
        >
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              if (busy || !name.trim()) return;
              setError("");
              setBusy(true);
              try {
                await projects.changeMetadata(editing.id, {
                  name: name.trim(),
                });
                setEditing(null);
              } catch (e) {
                setError(e);
              } finally {
                setBusy(false);
              }
            }}
          >
            <label>
              {t("tasks.versionName")}
              <input
                value={name}
                readOnly={busy}
                required
                onChange={(e) => {
                  setName(limitText(e.target.value, 120));
                  setError("");
                }}
              />
            </label>
            {error && (
              <p role="alert" className="form-error">
                {displayApiError(error, t)}
              </p>
            )}
            <button
              type="submit"
              className="primary-button"
              disabled={busy || !name.trim()}
            >
              {busy ? t("tasks.saving") : t("tasks.save")}
            </button>
          </form>
        </Modal>
      )}
      <div className="rail-bottom">
        <button
          type="button"
          className="sample-entry"
          aria-label={t("tasks.explore")}
          aria-current={sampleActive ? "page" : undefined}
          onClick={onOpenSample}
        >
          <Box size={17} aria-hidden="true" />
          <span className="sample-entry-copy">
            <strong>{t("tasks.explore")}</strong>
            <small>{t("tasks.sampleHint")}</small>
          </span>
          {sampleActive ? (
            <Check size={16} aria-hidden="true" />
          ) : (
            <ChevronRight size={16} aria-hidden="true" />
          )}
        </button>
        <p>
          <i />
          {t("tasks.switchHint")}
        </p>
      </div>
    </aside>
  );
}
