import { useTranslation } from "react-i18next";
import { useEffect, useState } from "react";
import { api } from "../api.js";
import { displayApiError } from "../apiErrors.js";
import OperationStatus from "../components/OperationStatus.jsx";

const size = (bytes = 0) =>
  bytes >= 1024 ** 3
    ? `${(bytes / 1024 ** 3).toFixed(1)} GB`
    : `${(bytes / 1024 ** 2).toFixed(1)} MB`;
export default function DataManagement() {
  const { t, i18n } = useTranslation();
  const [data, setData] = useState(null),
    [busy, setBusy] = useState(false);
  const [message, setMessage] = useState(""),
    [restore, setRestore] = useState("");
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    api("/maintenance", { signal: controller.signal })
      .then(setData)
      .catch((e) => {
        if (!controller.signal.aborted) {
          setFailed(true);
          setMessage(e);
        }
      });
    return () => controller.abort();
  }, []);
  async function reload() {
    setFailed(false);
    setBusy(true);
    setMessage("");
    try {
      setData(await api("/maintenance"));
    } catch (e) {
      setFailed(true);
      setMessage(e);
    } finally {
      setBusy(false);
    }
  }
  async function schedule(action, id) {
    if (busy) return;
    setFailed(false);
    setBusy(true);
    setMessage("");
    try {
      const result = await api("/maintenance", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, id: id || null }),
      });
      setMessage({ code: result.message_code, message: result.message });
      setRestore("");
      setData(await api("/maintenance"));
    } catch (e) {
      setFailed(true);
      setMessage(e);
    } finally {
      setBusy(false);
    }
  }
  async function cleanCache() {
    if (busy) return;
    setFailed(false);
    setBusy(true);
    setMessage("");
    try {
      const result = await api("/maintenance/cache", { method: "POST" });
      setMessage({ code: result.message_code, message: result.message });
      setData(await api("/maintenance"));
    } catch (e) {
      setFailed(true);
      setMessage(e);
    } finally {
      setBusy(false);
    }
  }
  return (
    <section aria-label={t("storage.local")}>
      <p>
        {data
          ? t("storage.size", {
              projects: size(data.project_bytes),
              cache: size(data.cache_bytes),
            })
          : t("storage.loading")}
      </p>
      {!data && message && (
        <button className="secondary-button" disabled={busy} onClick={reload}>
          {t("storage.retry")}
        </button>
      )}
      <p>{t("storage.autoBackup")}</p>
      {data?.pending?.action && (
        <p role="status">
          {data.pending.action === "restore"
            ? t("storage.nextRestore")
            : t("storage.nextCreate")}
          <button
            disabled={busy}
            className="text-button"
            onClick={() => schedule("cancel")}
          >
            {t("storage.unschedule")}
          </button>
        </p>
      )}
      <button
        className="secondary-button"
        disabled={busy || !data}
        onClick={() => schedule("backup")}
      >
        {t("storage.schedule")}
      </button>
      <button
        className="text-button"
        disabled={busy || !data?.cache_bytes}
        onClick={cleanCache}
      >
        {t("storage.clear")}
      </button>
      <p>{t("storage.retention")}</p>
      <p>{t("storage.where")}</p>
      <OperationStatus
        active={busy}
        failed={failed}
        label={t("storage.processing")}
        successLabel={t("storage.completed")}
      />
      {message && (
        <p role="status">
          {displayApiError(message, t)}
          <button className="text-button" onClick={() => setMessage("")}>
            {t("library.close")}
          </button>
        </p>
      )}
      {data?.backups.map((item) => (
        <div key={item.id} className="workspace-note">
          <span>
            {new Date(item.created_at).toLocaleString(i18n.language)} ·{" "}
            {size(item.bytes)}
          </span>
          <a
            href={`/api/maintenance/backups/${item.id}/download`}
            download
            onClick={() => setMessage({ localKey: "storage.downloadPrep" })}
          >
            {t("storage.download")}
          </a>
          <button
            className="text-button"
            disabled={busy}
            onClick={() => setRestore(item.id)}
          >
            {t("storage.restore")}
          </button>
          {restore === item.id && (
            <div>
              <p>{t("storage.confirm")}</p>
              <button
                disabled={busy}
                className="secondary-button"
                onClick={() => schedule("restore", item.id)}
              >
                {t("storage.confirmRestore")}
              </button>
              <button className="text-button" onClick={() => setRestore("")}>
                {t("storage.cancel")}
              </button>
            </div>
          )}
        </div>
      ))}
      {data && !data.backups.length && <p>{t("storage.noBackup")}</p>}
    </section>
  );
}
