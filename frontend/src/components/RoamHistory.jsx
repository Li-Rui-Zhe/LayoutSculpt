import { viewLabels } from "../sampleLabels.js";
import { useTranslation } from "react-i18next";
import { ArrowUpRight, Box } from "lucide-react";
import LoadingProgress from "./LoadingProgress.jsx";
import Modal from "./Modal.jsx";

export function historyDate(value, language) {
  return new Date(value).toLocaleString(language, {
    dateStyle: "medium",
    timeStyle: "short",
  });
}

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
  const { t, i18n } = useTranslation();
  const imageStatus = {
    ready: t("roam.generated"),
    failed: t("roam.failed"),
    generating: t("roam.generating"),
    queued: t("roam.queued"),
  };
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
            <strong>{viewLabels(item.context, i18n.language).roomName || t("roam.panorama")}</strong>
            <small>
              <time dateTime={item.created_at}>
                {historyDate(item.created_at, i18n.language)}
              </time>
              <span className="roam-history-status" data-status={item.status}>
                {item.context.projectId !== projectId && projectId
                  ? t("roam.inherited")
                  : imageStatus[item.status]}
              </span>
            </small>
          </span>
          {!pending && <ArrowUpRight size={17} />}
        </button>
      </li>
    );
  }
  return (
    <Modal title={t("roam.history")} className="roam-history" onClose={onClose}>
      {error && !loading && (
        <button type="button" className="secondary-button" onClick={onRetry}>
          {t("roam.retryHistory")}
        </button>
      )}
      {loading && (
        <LoadingProgress
          compact
          indeterminate
          label={t("roam.loadingHistory")}
        />
      )}
      <h3 className="roam-history-task-title">{projectTitle}</h3>
      {!loading && !error && records.length === 0 && (
        <p>{t("roam.emptyHistory")}</p>
      )}
      <ul className="roam-history-list">
        {[...batches].map(([key, items]) =>
          items[0].batch_id ? (
            <li key={key}>
              <details className="roam-history-batch">
                <summary>
                  {t("roam.batch")}{" "}
                  <time>{historyDate(items[0].created_at, i18n.language)}</time>
                  <span>
                    {items.filter((item) => item.status === "ready").length}/
                    {items.length} {t("roam.roomsDone")}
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
