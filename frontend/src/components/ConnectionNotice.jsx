import { useTranslation } from "react-i18next";
import { X } from "lucide-react";
import { useEffect, useState } from "react";
import { checkConnection } from "../connectionGuard.js";
import "./connectionNotice.css";

export default function ConnectionNotice({ serviceError = "", onRetry }) {
  const { t } = useTranslation();
  const [detected, setIssue] = useState(null);
  const [retry, setRetry] = useState(0);
  const [checking, setChecking] = useState(false);
  const [dismissed, setDismissed] = useState("");
  useEffect(() => {
    let live = true,
      running = false,
      controller;
    const check = async () => {
      if (running || document.hidden) return;
      running = true;
      controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 8000);
      setChecking(true);
      try {
        await checkConnection({ signal: controller.signal, force: true });
        if (live) {
          setIssue(null);
          if (!serviceError) setDismissed("");
        }
      } catch (error) {
        if (live)
          setIssue({
            code: error.code || "unavailable",
            localKey: error.localKey || "utility.cannotReachTheWorkspaceServiceStart",
          });
      } finally {
        clearTimeout(timeout);
        running = false;
        if (live) setChecking(false);
      }
    };
    check();
    const interval = setInterval(check, 30000);
    window.addEventListener("focus", check);
    window.addEventListener("online", check);
    return () => {
      live = false;
      controller?.abort();
      clearInterval(interval);
      window.removeEventListener("focus", check);
      window.removeEventListener("online", check);
    };
  }, [retry, serviceError]);
  const issue =
    detected ||
    (serviceError ? { code: "tasks", message: serviceError } : null);
  const issueKey = issue ? `${issue.code}:${issue.localKey || issue.message}` : "";
  if (!issue || dismissed === issueKey) return null;
  return (
    <aside
      className="connection-notice"
      role="alert"
      aria-label={t("utility.workspaceConnection")}
    >
      <div>
        <strong>{issue.localKey ? t(issue.localKey) : issue.message}</strong>
        {issue.code === "origin" ? (
          <p>{t("utility.fixTheConfigurationAndRetryBack")}</p>
        ) : (
          issue.code !== "tasks" && (
            <p>{t("utility.doubleClickTheWorkspaceLauncherIn")}</p>
          )
        )}
      </div>
      <button
        disabled={checking}
        onClick={() => {
          onRetry?.();
          setRetry((value) => value + 1);
        }}
      >
        {checking ? t("utility.checking") : t("utility.checkAgain")}
      </button>
      {issue.code === "origin" && (
        <a
          href={`http://127.0.0.1:8000/${location.search}${location.hash}`}
          target="_blank"
          rel="noreferrer"
        >
          {t("utility.openWorkspaceInANewTab")}
        </a>
      )}
      <button
        aria-label={t("utility.dismissConnectionNotice")}
        onClick={() => setDismissed(issueKey)}
      >
        <X size={16} aria-hidden="true" />
      </button>
    </aside>
  );
}
