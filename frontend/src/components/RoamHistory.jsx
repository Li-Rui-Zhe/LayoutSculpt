import { ArrowUpRight, Box } from "lucide-react";
import LoadingProgress from "./LoadingProgress.jsx";
import Modal from "./Modal.jsx";

export const historyDate = new Intl.DateTimeFormat("zh-CN", {
  dateStyle: "medium",
  timeStyle: "short",
});
const imageStatus = {
  ready: "已生成",
  failed: "未完成",
  generating: "生成中",
  queued: "排队中",
};

export default function RoamHistory({
  records,
  projectTitle,
  projectId,
  loading,
  error,
  onRetry,
  onClose,
  onOpen,
}) {
  const batches = new Map();
  for (const item of records) {
    const key = item.batch_id || item.id;
    if (!batches.has(key)) batches.set(key, []);
    batches.get(key).push(item);
  }
  function imageRow(item) {
    const pending = ["generating", "queued"].includes(item.status);
    return (
      <li key={item.id}>
        <button type="button" disabled={pending} onClick={() => onOpen(item)}>
          {item.thumbnail_url ? (
            <img src={item.thumbnail_url} loading="lazy" alt="" />
          ) : (
            <span className="roam-history-placeholder">
              <Box size={18} />
            </span>
          )}
          <span className="roam-history-meta">
            <strong>{item.context.roomName || "全景取景"}</strong>
            <small>
              <time dateTime={item.created_at}>
                {historyDate.format(new Date(item.created_at))}
              </time>
              <span className="roam-history-status" data-status={item.status}>
                {item.context.projectId !== projectId && projectId ? "已沿用" : imageStatus[item.status]}
              </span>
            </small>
          </span>
          {!pending && <ArrowUpRight size={17} />}
        </button>
      </li>
    );
  }
  return (
    <Modal title="漫游历史" className="roam-history" onClose={onClose}>
      {error && !loading && (
        <button type="button" className="secondary-button" onClick={onRetry}>
          重试读取全景记录
        </button>
      )}
      {loading && (
        <LoadingProgress compact indeterminate label="正在读取全景记录" />
      )}
      <h3 className="roam-history-task-title">{projectTitle}</h3>
      {!loading && !error && records.length === 0 && (
        <p>这个户型还没有全景记录。</p>
      )}
      <ul className="roam-history-list">
        {[...batches].map(([key, items]) =>
          items[0].batch_id ? (
            <li key={key}>
              <details className="roam-history-batch">
                <summary>
                  批量生成全景{" "}
                  <time>
                    {historyDate.format(new Date(items[0].created_at))}
                  </time>
                  <span>
                    {items.filter((item) => item.status === "ready").length}/
                    {items.length} 间完成
                  </span>
                </summary>
                <ul className="roam-history-list">{items.map(imageRow)}</ul>
              </details>
            </li>
          ) : (
            imageRow(items[0])
          ),
        )}
      </ul>
    </Modal>
  );
}
