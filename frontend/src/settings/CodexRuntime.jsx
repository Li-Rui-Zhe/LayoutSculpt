import { displayApiError } from "../apiErrors.js";
import { connectionMessage, needsCodexSetup } from "./connectionState.js";
import { useTranslation } from "react-i18next";
import OperationStatus from "../components/OperationStatus.jsx";
import { useEffect, useRef, useState } from "react";
import {
  Monitor,
  CheckCircle2,
  ExternalLink,
  RefreshCw,
  AlertCircle,
  X,
} from "lucide-react";
import { api } from "../api.js";
import CodexInstall from "./CodexInstall.jsx";

export default function CodexRuntime({
  initial,
  connection,
  busy,
  onPhase,
  onResult,
  onEnvironment,
  onConnect,
}) {
  const { t } = useTranslation();
  const [report, setReport] = useState(initial);
  const [operation, setOperation] = useState("");
  const [error, setError] = useState("");
  const [login, setLogin] = useState({ status: "idle" });
  const request = useRef(null),
    sequence = useRef(0),
    alive = useRef(true);
  const callbacks = useRef({ onPhase, onResult, onEnvironment, onConnect });
  callbacks.current = { onPhase, onResult, onEnvironment, onConnect };
  useEffect(() => {
    setReport(initial);
  }, [initial]);
  useEffect(() => {
    alive.current = true;
    api("/ai/codex/login")
      .then((value) => {
        if (alive.current && value.status === "waiting") {
          setLogin(value);
          callbacks.current.onPhase("login");
        }
      })
      .catch(() => {});
    return () => {
      alive.current = false;
      ++sequence.current;
      request.current?.abort();
    };
  }, []);
  useEffect(() => {
    if (login.status !== "waiting") return;
    let active = true,
      timer,
      controller;
    const poll = async () => {
      controller = new AbortController();
      try {
        const value = await api("/ai/codex/login", {
          signal: controller.signal,
        });
        if (!active) return;
        setLogin(value);
        setError("");
        if (value.status !== "waiting") {
          callbacks.current.onPhase("idle");
          if (value.status === "succeeded") await callbacks.current.onConnect();
          return;
        }
      } catch (e) {
        if (active) setError({ key: "connections.loginRetry" });
      }
      if (active) timer = setTimeout(poll, 2000);
    };
    timer = setTimeout(poll, 1000);
    return () => {
      active = false;
      clearTimeout(timer);
      controller?.abort();
    };
  }, [login.status]);
  const run = async (action) => {
    const token = ++sequence.current;
    const controller = new AbortController();
    request.current = controller;
    setOperation(action);
    setError("");
    onPhase("checking");
    try {
      const value = await api(`/ai/codex/${action}`, {
        method: "POST",
        signal: controller.signal,
        timeoutMs: 65000,
      });
      if (token !== sequence.current) return;
      const diagnostics = value.diagnostics || value;
      setReport(diagnostics);
      onResult(value.catalog, diagnostics, action !== "updates");
    } catch (e) {
      if (token === sequence.current) setError(e);
    } finally {
      if (token === sequence.current) {
        setOperation("");
        onPhase("idle");
      }
    }
  };
  const startLogin = async () => {
    const popup = window.open("about:blank", "_blank");
    if (popup) popup.opener = null;
    setError("");
    onPhase("login");
    try {
      const value = await api("/ai/codex/login", {
        method: "POST",
        timeoutMs: 45000,
      });
      if (!alive.current) {
        popup?.close();
        return;
      }
      setLogin(value);
      if (value.url && popup) popup.location.href = value.url;
      else popup?.close();
    } catch (e) {
      popup?.close();
      if (alive.current) {
        setError(e);
        onPhase("idle");
      }
    }
  };
  const cancelLogin = async () => {
    try {
      const value = await api("/ai/codex/login/cancel", { method: "POST" });
      if (alive.current) {
        setLogin(value);
        onPhase("idle");
      }
    } catch (e) {
      if (alive.current) setError(e);
    }
  };
  const installed = async (value) => {
    if (!alive.current) return;
    setReport(value.diagnostics);
    onResult(null, value.diagnostics, true);
    try {
      await onEnvironment(true);
    } catch {
      setError({ key: "connections.runtimeDone" });
    }
  };
  const setupRequired = needsCodexSetup(connection, report);
  const ready = !setupRequired && report?.status === "ready";
  const isolated = connection.environment === "isolated";
  const needLogin =
    !setupRequired &&
    (report?.action === "login" || report?.code === "authentication");
  const disconnected = report?.status === "disconnected";
  const installer = (
    <CodexInstall
      disabled={busy}
      fallback={setupRequired}
      update={report?.update}
      onBusy={(active) =>
        onPhase(
          active
            ? "installing"
            : (current) => (current === "installing" ? "idle" : current),
        )
      }
      onComplete={installed}
    />
  );
  return (
    <div
      className="ai-runtime ai-runtime-simple"
      aria-label={t("connections.cli")}
    >
      <div
        className="ai-codex-detected"
        data-ready={ready || undefined}
        role="status"
      >
        {ready ? (
          <CheckCircle2 size={22} aria-hidden="true" />
        ) : (
          <Monitor size={22} aria-hidden="true" />
        )}
        <div>
          <strong>
            {setupRequired
              ? t(
                  report?.code === "incompatible"
                    ? "connections.incompatible"
                    : "connections.notFound",
                )
              : ready
                ? t("connections.online")
                : needLogin
                  ? t("connections.login")
                  : disconnected
                    ? t("connections.offline")
                    : isolated
                      ? t("connections.isolated")
                      : connection.managed
                        ? t("connections.cliLocal")
                        : t("connections.found")}
          </strong>
          {ready && (
            <p>
              {isolated
                ? t("connections.projectEnv")
                : t("connections.localConfig")}
            </p>
          )}
        </div>
        {disconnected && (
          <button
            className="ai-text-button"
            disabled={busy || report?.active_tasks > 0}
            onClick={() => run("reconnect")}
          >
            {operation === "reconnect"
              ? t("connections.connecting")
              : t("connections.reconnect")}
          </button>
        )}
      </div>
      {(report?.message_code || report?.message) &&
        !setupRequired &&
        !needLogin &&
        !disconnected &&
        report.status !== "unchecked" &&
        !ready && (
          <p className="ai-field-help">{connectionMessage(report, t)}</p>
        )}
      {needLogin && login.status !== "waiting" && (
        <div className="ai-login-action">
          <button
            className="secondary-button"
            disabled={busy}
            onClick={startLogin}
          >
            <ExternalLink size={15} />
            {t("connections.loginConnect")}
          </button>
        </div>
      )}
      <OperationStatus
        active={login.status === "waiting"}
        failed={login.status === "failed"}
        cancelled={login.status === "cancelled"}
        label={t("connections.pendingLogin")}
        successLabel={t("connections.loggedIn")}
        background
      />
      {login.status === "waiting" && (
        <div className="ai-login-wait" role="status">
          <div>
            <strong>{t("connections.waiting")}</strong>
            <p>{t("connections.automatic")}</p>
            <a href={login.url} target="_blank" rel="noreferrer">
              {t("connections.open")} <ExternalLink size={12} />
            </a>
          </div>
          <button className="ai-text-button" onClick={cancelLogin}>
            {t("connections.cancel")}
          </button>
        </div>
      )}
      {login.status === "failed" && (
        <p role="alert" className="ai-feedback error">
          {connectionMessage(login, t)}
        </p>
      )}
      {error && (
        <p className="ai-feedback error" role="alert">
          <AlertCircle size={15} />
          {error.key ? t(error.key) : displayApiError(error, t)}
          <button
            aria-label={t("connections.close")}
            onClick={() => setError("")}
          >
            <X size={16} aria-hidden="true" />
          </button>
        </p>
      )}
      {setupRequired && installer}
      <details className="ai-advanced">
        <summary>{t("connections.advanced")}</summary>
        <dl className="ai-runtime-facts">
          <div>
            <dt>{t("connections.currentVersion")}</dt>
            <dd>{report?.version || t("connections.detect")}</dd>
          </div>
          <div>
            <dt>{t("connections.mode")}</dt>
            <dd>
              {isolated ? t("connections.project") : t("connections.local")}
            </dd>
          </div>
        </dl>
        <div className="ai-runtime-actions">
          <button
            className="ai-text-button"
            disabled={busy}
            onClick={() => run("check")}
          >
            {operation === "check"
              ? t("connections.checking")
              : t("connections.check")}
          </button>
          {!disconnected && (
            <button
              className="ai-text-button"
              disabled={busy || report?.active_tasks > 0}
              onClick={() => run("reconnect")}
            >
              <RefreshCw size={13} />
              {t("connections.reconnect")}
            </button>
          )}
          <button
            className="ai-text-button"
            disabled={busy}
            onClick={() => run("updates")}
          >
            {operation === "updates"
              ? t("connections.checkingUpdates")
              : t("connections.updates")}
          </button>
        </div>
        {report?.update && (
          <p className="ai-field-help">
            {report.update.status === "ok"
              ? t(
                  report.update.available
                    ? "connections.available"
                    : "connections.stable",
                  { version: report.update.latest_version },
                )
              : connectionMessage(report.update, t)}
          </p>
        )}
        {!setupRequired && (connection.managed || isolated) && installer}
        {connection.managed && (
          <p className="ai-field-help">{t("connections.updateNote")}</p>
        )}
      </details>
    </div>
  );
}
