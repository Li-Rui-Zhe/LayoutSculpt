import { displayApiError } from "../apiErrors.js";
import { useTranslation } from "react-i18next";
import { InlineProgress } from "../components/LoadingProgress.jsx";
import OperationStatus from "../components/OperationStatus.jsx";
import { useEffect, useRef, useState } from "react";
import {
  Download,
  RefreshCw,
  RotateCcw,
  CheckCircle2,
  AlertCircle,
} from "lucide-react";
import { api } from "../api.js";
import { connectionMessage } from "./connectionState.js";

const activeJob = (job) => ["queued", "running"].includes(job?.status);
const megabytes = (value) => `${(value / 1024 / 1024).toFixed(1)} MB`;
const cancellable = (job) =>
  activeJob(job) && !["activate", "reconnect", "restore"].includes(job.stage);

export default function CodexInstall({ disabled, update, onBusy, onComplete }) {
  const { t } = useTranslation();
  const [state, setState] = useState(null);
  const [error, setError] = useState("");
  const [sending, setSending] = useState(false);
  const [loading, setLoading] = useState(true);
  const request = useRef(null);
  const timer = useRef(null);
  const alive = useRef(false);
  const seenJob = useRef(null);
  const sequence = useRef(0);
  const callbacks = useRef({ onBusy, onComplete });
  callbacks.current = { onBusy, onComplete };

  const accept = (value) => {
    if (!alive.current) return;
    setState(value);
    setError("");
    const running = activeJob(value.job);
    callbacks.current.onBusy(running);
    if (!running && seenJob.current && value.job?.id === seenJob.current) {
      seenJob.current = null;
      callbacks.current.onComplete(value);
    }
    if (running) {
      seenJob.current = value.job.id;
      clearTimeout(timer.current);
      timer.current = setTimeout(load, 1200);
    }
  };
  const load = async () => {
    const current = ++sequence.current;
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    try {
      const value = await api("/ai/codex/installation", {
        signal: controller.signal,
      });
      if (current === sequence.current) accept(value);
    } catch (e) {
      if (alive.current && current === sequence.current) {
        setError({ key: "connections.pendingDownload", error: e });
        // A lost polling response is not evidence that the installer stopped.
        timer.current = setTimeout(load, 3000);
      }
    } finally {
      if (alive.current) setLoading(false);
    }
  };
  useEffect(() => {
    alive.current = true;
    void load();
    return () => {
      alive.current = false;
      ++sequence.current;
      clearTimeout(timer.current);
      request.current?.abort();
    };
  }, []);
  const act = async (action) => {
    const current = ++sequence.current;
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    clearTimeout(timer.current);
    setSending(true);
    setError("");
    callbacks.current.onBusy(true);
    try {
      const value = await api(
        action === "cancel" ? "/ai/codex/install/cancel" : "/ai/codex/install",
        {
          method: "POST",
          signal: controller.signal,
          headers: { "Content-Type": "application/json" },
          ...(action !== "cancel" ? { body: JSON.stringify({ action }) } : {}),
        },
      );
      if (current === sequence.current) accept(value);
    } catch (e) {
      if (alive.current && current === sequence.current) {
        setError({ key: "connections.confirm", error: e });
        // POST can succeed even when its response is lost; poll before retrying.
        if (!e.status) timer.current = setTimeout(load, 1000);
        else callbacks.current.onBusy(false);
      }
    } finally {
      if (alive.current) setSending(false);
    }
  };
  const job = state?.job;
  const message = connectionMessage(job, t);
  const running = activeJob(job);
  const locked = disabled || sending || loading || running || !!error;
  const progress = job?.total_bytes
    ? Math.min(100, Math.round((job.downloaded_bytes / job.total_bytes) * 100))
    : null;
  return (
    <div
      className="ai-cli-install"
      aria-label={t("connections.installTitle")}
      aria-busy={running || sending}
    >
      <div className="ai-cli-install-heading">
        <div>
          <h4>{t("connections.manage")}</h4>
          <p>{t("connections.official")}</p>
        </div>
        <span>
          {state?.managed
            ? t("connections.managed")
            : t("connections.localCli")}
        </span>
      </div>
      <div className="ai-cli-install-actions">
        <button
          className="primary-button"
          disabled={locked}
          onClick={() => act(state?.managed ? "install" : "isolated")}
        >
          <InlineProgress
            active={running || sending}
            failed={job?.status === "failed" || (!running && !!error)}
            cancelled={job?.status === "cancelled"}
            fallback={<Download size={14} />}
          />
          {running
            ? t("connections.processing")
            : update?.available === true
              ? t("connections.upgrade", { version: update.latest_version })
              : state?.managed && update?.available === false
                ? t("connections.reset")
                : t("connections.prepare")}
        </button>
        {state?.can_rollback && (
          <button
            className="secondary-button"
            disabled={locked}
            onClick={() => act("rollback")}
          >
            <RotateCcw size={13} />
            {t("connections.rollback")}
          </button>
        )}
        {state?.can_use_system && (
          <button
            className="ai-text-button"
            disabled={locked}
            onClick={() => act("system")}
          >
            {t("connections.restore")}
          </button>
        )}
        {cancellable(job) && (
          <button
            className="ai-text-button"
            disabled={sending}
            onClick={() => act("cancel")}
          >
            {t("connections.abort")}
          </button>
        )}
      </div>
      <p className="ai-cli-install-note">
        {state?.environment === "isolated"
          ? t("connections.isolatedSetup")
          : t("connections.localSetup")}
      </p>
      {state?.managed && state.environment !== "isolated" && (
        <button
          className="ai-text-button"
          disabled={locked}
          onClick={() => act("isolated")}
        >
          {t("connections.switch")}
        </button>
      )}
      {state?.install_dir && (
        <details className="ai-install-location">
          <summary>{t("connections.path")}</summary>
          <p className="ai-cli-install-path">{state.install_dir}</p>
        </details>
      )}
      {job && (
        <div
          className={`ai-cli-job ${job.status}`}
          role="status"
          aria-live="polite"
        >
          <div>
            {!running && job.status === "succeeded" ? (
              <CheckCircle2 size={15} />
            ) : !running ? (
              <AlertCircle size={15} />
            ) : null}
            <strong>{message}</strong>
          </div>
          {job.downloaded_bytes != null && (
            <>
              <small>
                {megabytes(job.downloaded_bytes)}
                {job.total_bytes
                  ? t("connections.progress", {
                      total: megabytes(job.total_bytes),
                      percent: progress,
                    })
                  : t("connections.downloading")}
              </small>
            </>
          )}
          <OperationStatus
            active={running}
            failed={job.status === "failed"}
            cancelled={job.status === "cancelled"}
            operationKey={job.id}
            label={message}
            successLabel={t("connections.cliReady")}
            estimated
            estimateFrom={10}
            estimateTo={70}
            progress={
              job.stage === "download"
                ? progress == null
                  ? undefined
                  : 10 + progress * 0.6
                : ({
                    resolve: 5,
                    extract: 75,
                    verify: 85,
                    activate: 93,
                    reconnect: 97,
                    restore: 90,
                  }[job.stage] ?? 2)
            }
          />
          <ol aria-label={t("connections.steps")}>
            {(job.events || []).slice(-5).map((event, index) => (
              <li key={`${event.at}-${index}`}>{connectionMessage(event, t)}</li>
            ))}
          </ol>
        </div>
      )}
      {error && (
        <div className="ai-feedback error" role="alert">
          <span>{t(error.key, { error: displayApiError(error.error, t) })}</span>
          <button disabled={sending} onClick={load}>
            <RefreshCw size={12} />
            {t("connections.status")}
          </button>
        </div>
      )}
    </div>
  );
}
