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

export const statusNames = {
  queued: "排队中",
  running: "生成中",
  awaiting_review: "待核对",
  succeeded: "已完成",
  failed: "失败",
  cancelled: "已取消",
};
export function StatusBadge({ status }) {
  const Icon =
    {
      queued: Clock3,
      running: Box,
      awaiting_review: AlertCircle,
      succeeded: Check,
      failed: AlertCircle,
      cancelled: Clock3,
    }[status] || Box;
  return (
    <span className={`status-badge ${status}`}>
      <Icon size={11} aria-hidden="true" />
      {statusNames[status] || "示例"}
    </span>
  );
}
const modeLabels = { model: "自主 3D", roam: "漫游白模", unknown: "待归类" };

export default function TaskRail({
  projects,
  creating,
  open,
  onClose,
  onSelect,
  sampleActive,
  onOpenSample,
}) {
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
  const search = query.trim().toLowerCase();
  const filtered =
    !!search || mode !== "all" || groupId !== "all" || filter !== "all";
  const matchingJobs = projects.jobs.filter((job) => {
    if (groupId !== "all" && job.projectId !== groupId) return false;
    if (mode !== "all" && taskMode(job) !== mode) return false;
    if (!search) return true;
    const text = [job.name, job.result?.title, job.id, modeLabels[taskMode(job)]];
    return text.join(" ").toLowerCase().includes(search);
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
      aria-label="生成任务栏"
    >
      {comparing && (
        <VersionCompare
          job={comparing}
          versions={
            projects.groups.find((g) => g.id === comparing.projectId)
              ?.versions || []
          }
          onClose={() => setComparing(null)}
          onRestore={async (document) => {
            const item = await projects.edit(comparing.id, document, {
              selectResult: false,
            });
            onSelect(item);
          }}
        />
      )}
      <div className="rail-top">
        <div className="rail-title">
          <FolderOpen size={18} aria-hidden="true" />
          <h2>我的方案</h2>
          <span>
            {projects.jobs
              .filter((job) => !job.archived)
              .length.toString()
              .padStart(2, "0")}
          </span>
          <button ref={closeButton} type="button" onClick={onClose} aria-label="关闭我的方案">
            <X size={18} aria-hidden="true" />
          </button>
        </div>
        <div className="task-mode-tabs" role="group" aria-label="生成类型">
          {Object.entries({ all: "全部", ...modeLabels }).map(([id, label]) => (
            <button
              key={id}
              type="button"
              aria-pressed={mode === id}
              onClick={() => setMode(id)}
            >
              {label}
            </button>
          ))}
        </div>
        <label className="task-search">
          <Search size={14} />
          <input
            type="search"
            aria-label="搜索任务"
            placeholder={
              projects.hasMoreHistory
                ? "搜索已加载任务的名称、类型或编号"
                : "搜索任务名称、类型或编号"
            }
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </label>
        <div className="task-filters" aria-label="任务筛选">
          {[
            ["all", "全部"],
            ["active", "进行中"],
            ["done", "已完成"],
            ["failed", "失败"],
            ["archived", "已归档"],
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
        项目分组
        <select
          aria-label="项目分组"
          value={groupId}
          onChange={(e) => setGroupId(e.target.value)}
        >
          <option value="all">全部项目</option>
          {projects.groups.map((g) => (
            <option key={g.id} value={g.id}>
              {g.name} · {g.versions.length} 个版本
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
                setError(e.message);
              } finally {
                setBusy(false);
              }
            }}
          >
            {filter === "archived" ? "恢复整个项目" : "归档整个项目"}
          </button>
        </div>
      )}
      <div className="task-list">
        {projects.hasMoreHistory && (
          <p className="field-note">
            当前显示最近任务及关联父版本。筛选、统计与比较仅针对已加载记录，可继续加载历史。
          </p>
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
                  {projects.hasMoreHistory ? "版本" : `V${job.version}`} · #
                  {job.id.slice(0, 6).toUpperCase()}
                </span>
                <span
                  className="task-type"
                  data-mode={taskMode(job)}
                  title={
                    job.options?.creation_mode
                      ? "任务类型"
                      : "旧任务按家具类型显示，可在版本操作中修改"
                  }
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
                      ? "请核对墙体与门窗"
                      : job.edited_of
                        ? "人工设计版本"
                        : job.restructure_of
                          ? "结构复核版本"
                          : job.refine_of
                            ? "家具规划版本"
                            : job.rebuild_of
                              ? "三维效果更新"
                              : job.result?.title || job.stage}
                  </p>
                  <time>
                    {new Date(job.created_at).toLocaleString("zh-CN", {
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
              <summary aria-label={`${job.name}的版本操作`}>版本操作</summary>
              <div className="project-version-actions">
                <label>
                  任务类型
                  <select
                    aria-label={`${job.name}的任务类型`}
                    value={job.options?.creation_mode || "unknown"}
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
                        setError(e.message);
                      } finally {
                        setBusy(false);
                      }
                    }}
                  >
                    {!job.options?.creation_mode && (
                      <option value="unknown" disabled>
                        {taskMode(job) === "unknown"
                          ? "待归类"
                          : "自动识别为" + modeLabels[taskMode(job)]}
                      </option>
                    )}
                    <option value="model">自主 3D</option>
                    <option value="roam">漫游白模</option>
                  </select>
                </label>
                {job.status === "succeeded" && (
                  <button onClick={() => setComparing(job)}>比较</button>
                )}
                <button
                  disabled={busy}
                  onClick={() => {
                    setEditing(job);
                    setName(job.name);
                    setError("");
                  }}
                >
                  重命名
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
                      setError(e.message);
                    } finally {
                      setBusy(false);
                    }
                  }}
                >
                  {job.archived ? "恢复" : "归档"}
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
            {projects.historyLoading ? "正在加载…" : "加载更多历史任务"}
          </button>
        )}
        {!jobs[filter].length && (
          <div className="rail-empty">
            <FolderOpen size={27} />
            <p role="status">
              {projects.loading
                ? "正在读取任务…"
                : filtered
                  ? "当前筛选条件下没有方案"
                  : "这里将保存你的设计任务"}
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
                清除筛选
              </button>
            )}
          </div>
        )}
      </div>
      {error && !editing && (
        <p role="alert" className="form-error">
          {error}
        </p>
      )}
      {editing && (
        <Modal
          title="重命名设计版本"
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
                await projects.changeMetadata(editing.id, { name: name.trim() });
                setEditing(null);
              } catch (e) {
                setError(e.message);
              } finally {
                setBusy(false);
              }
            }}
          >
            <label>
              版本名称
              <input
                value={name}
                readOnly={busy}
                maxLength={120}
                required
                onChange={(e) => {
                  setName(e.target.value);
                  setError("");
                }}
              />
            </label>
            {error && <p role="alert" className="form-error">{error}</p>}
            <button
              type="submit"
              className="primary-button"
              disabled={busy || !name.trim()}
            >
              {busy ? "正在保存…" : "保存名称"}
            </button>
          </form>
        </Modal>
      )}
      <div className="rail-bottom">
        <button
          type="button"
          className="sample-entry"
          aria-label="探索示例空间"
          aria-current={sampleActive ? "page" : undefined}
          onClick={onOpenSample}
        >
          <Box size={17} aria-hidden="true" />
          <span className="sample-entry-copy">
            <strong>探索示例空间</strong>
            <small>体验三维设计与材质搭配</small>
          </span>
          {sampleActive ? (
            <Check size={16} aria-hidden="true" />
          ) : (
            <ChevronRight size={16} aria-hidden="true" />
          )}
        </button>
        <p>
          <i />
          每次生成独立保存 · 切换不打断任务
        </p>
      </div>
    </aside>
  );
}
