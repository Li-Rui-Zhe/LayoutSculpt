import { displayApiError } from "../apiErrors.js";
import { useTranslation } from "react-i18next";
import { useEffect, useRef, useState } from "react";
import {
  AlertCircle,
  CheckCircle2,
  Download,
  ExternalLink,
  FileUp,
  RefreshCw,
  ScanLine,
} from "lucide-react";
import { api } from "../api.js";
import { connectionMessage } from "./connectionState.js";
import "./layoutLensPanel.css";

const progress = {
  check: "connections.checkModel",
  install: "connections.installModel",
  import: "connections.verifyModel",
};

export default function LayoutLensPanel({ settings, lastStatus }) {
  const { t } = useTranslation();
  const [state, setState] = useState(null);
  const [operation, setOperation] = useState("check");
  const [failure, setError] = useState("");
  const error = failure?.key
    ? t(failure.key, { version: failure.version })
    : displayApiError(failure, t);
  const input = useRef(null);
  const request = useRef(null);

  async function run(action, file) {
    if (request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setOperation(action);
    setError("");
    try {
      const options = { signal: controller.signal, timeoutMs: 40000 };
      let path = "/ai/layoutlens";
      if (action !== "check") {
        path += "/" + action;
        options.method = "POST";
        options.timeoutMs = 540000;
        if (file) {
          options.body = new FormData();
          options.body.append("file", file);
        }
      }
      const result = await api(path, options);
      if (!controller.signal.aborted) setState(result);
    } catch (e) {
      if (!controller.signal.aborted) setError(e);
    } finally {
      if (request.current === controller) {
        request.current = null;
        setOperation("");
      }
    }
  }

  useEffect(() => {
    void run("check");
  }, [settings]);
  useEffect(() => {
    return () => {
      request.current?.abort();
      request.current = null;
    };
  }, []);
  useEffect(() => {
    if (state?.status !== "busy" || error || operation) return;
    const timer = setTimeout(() => run("check"), 1500);
    return () => clearTimeout(timer);
  }, [state, error, operation]);

  function selectModel(event) {
    const file = event.target.files[0];
    event.target.value = "";
    if (!file) return;
    if (file.size !== state.size) {
      setError({ key: "connections.fileSize", version: state.version });
      return;
    }
    void run("import", file);
  }

  const status = state?.status;
  const ready = status === "ready";
  const busy = !!operation || (status === "busy" && !error);
  const needsModel =
    state?.download_url &&
    !ready &&
    !["runtime", "python", "busy"].includes(status);
  const canInstall =
    state?.auto_install && (needsModel || status === "runtime");
  const retryDownload =
    status === "missing" &&
    state.auto_install &&
    ["network", "download"].includes(lastStatus);
  const firstDownload = status === "missing" && !retryDownload;
  const size = state && (state.size / 1024 / 1024).toFixed(1);
  const actionLabel =
    status === "runtime"
      ? t("connections.runtime")
      : firstDownload
        ? t("connections.download")
        : t("connections.retry");
  const warning = !busy && (error || (!ready && !firstDownload));
  let message = connectionMessage(state, t);
  if (ready) message = t("connections.ready");
  if (retryDownload) message = t("connections.network");
  if (firstDownload) {
    message = state.auto_install
      ? t("connections.autoDownload")
      : t("connections.install");
  }

  return (
    <section
      className="lens-panel"
      aria-label={t("connections.lens")}
      aria-busy={busy}
      data-priority={
        lastStatus &&
        !["checking", "disabled", "inconclusive"].includes(lastStatus)
      }
    >
      <header>
        <span className="lens-icon">
          <ScanLine size={21} aria-hidden="true" />
        </span>
        <div>
          <h2>
            LayoutLens
            {state && <span>{state.version || t("connections.custom")}</span>}
          </h2>
          <p>{t("connections.lensNote")}</p>
        </div>
      </header>
      <div className="lens-status-row">
        <div role="status" className="lens-state" data-warning={!!warning}>
          {warning && <AlertCircle size={16} aria-hidden="true" />}
          {ready && !busy && !error && (
            <CheckCircle2 size={16} aria-hidden="true" />
          )}
          <span>
            {error || (progress[operation] ? t(progress[operation]) : message)}
          </span>
        </div>
        {canInstall && (
          <button
            className="primary-button"
            type="button"
            disabled={busy}
            onClick={() => run("install")}
          >
            {firstDownload ? <Download size={15} /> : <RefreshCw size={15} />}
            {actionLabel}
          </button>
        )}
        {!busy && error && (
          <button
            className="ai-text-button"
            type="button"
            onClick={() => run("check")}
          >
            <RefreshCw size={14} /> {t("connections.checkAgain")}
          </button>
        )}
      </div>
      {state && !ready && !state.auto_install && (
        <p className="lens-offline">{t("connections.manualNote")}</p>
      )}
      {needsModel && (
        <div className="lens-manual">
          <p>
            {t("connections.manual")} <span>LayoutLens.onnx · {size} MiB</span>
          </p>
          <div>
            <a href={state.download_url} target="_blank" rel="noreferrer">
              {t("connections.github")} <ExternalLink size={14} />
            </a>
            <input
              ref={input}
              hidden
              type="file"
              accept=".onnx"
              onChange={selectModel}
            />
            <button
              type="button"
              className="secondary-button"
              disabled={busy}
              onClick={() => input.current.click()}
            >
              <FileUp size={15} /> {t("connections.import")}
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
