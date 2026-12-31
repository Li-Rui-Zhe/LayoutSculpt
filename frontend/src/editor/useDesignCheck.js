import { useEffect, useMemo, useState } from "react";
import { api } from "../api.js";
import { useTranslation } from "react-i18next";
import { displayApiError } from "../apiErrors.js";

export function useDesignCheck(document, enabled) {
  const { t, i18n } = useTranslation();
  const [result, setResult] = useState({ status: "idle", issues: [] });
  useEffect(() => {
    if (!enabled || !document) {
      setResult({ status: "idle", issues: [] });
      return;
    }
    let live = true;
    const controller = new AbortController();
    setResult({ status: "checking", issues: [] });
    const timer = setTimeout(async () => {
      try {
        const data = await api("/design/check", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            ...document,
            name: i18n.t("draft.designCheck"),
          }),
          signal: controller.signal,
        });
        if (live) setResult({ status: "done", ...data });
      } catch (e) {
        if (live) setResult({ status: "error", error: e });
      }
    }, 700);
    return () => {
      live = false;
      clearTimeout(timer);
      controller.abort();
    };
  }, [document, enabled]);
  return useMemo(() => {
    if (result.error) {
      const text = displayApiError(result.error, t);
      return { status: result.status, issues: [{ severity: "warning", text }] };
    }
    const issues = result.issues.map((issue) =>
      issue.error_code ? { ...issue, text: displayApiError(issue, t) } : issue,
    );
    return { status: result.status, issues };
  }, [result, t]);
}
