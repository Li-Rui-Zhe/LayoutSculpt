import { displayApiError } from "../apiErrors.js";
import { limitText } from "../text.js";
import { useTranslation } from "react-i18next";
import { useEffect, useRef, useState } from "react";
import { api } from "../api.js";
import ModelFields from "../components/ModelFields.jsx";
import { useModels } from "../hooks/useModels.js";

function ReviewForm({ job, document, selected, onApply, onLocate }) {
  const { t } = useTranslation();
  const models = useModels({
    initialModel: job.options?.model,
    initialEffort: job.options?.reasoning_effort,
  });
  const [notes, setNotes] = useState("");
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [result, setResult] = useState(null);
  const request = useRef(null),
    latest = useRef(document);
  latest.current = document;
  useEffect(() => () => request.current?.abort(), []);
  const target = document.layout[selected.type]?.[selected.index];
  const stale = result && result.base !== JSON.stringify(document);
  const run = async () => {
    if (request.current || !target) return;
    const controller = new AbortController();
    request.current = controller;
    const base = JSON.stringify(document);
    setBusy(true);
    setError("");
    setResult(null);
    try {
      const response = await api(`/jobs/${job.id}/review-local`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: controller.signal,
        timeoutMs: 190000,
        body: JSON.stringify({
          ...document,
          target_type: selected.type,
          target_id: target.id,
          notes,
          model: models.model || null,
          reasoning_effort: models.effort || null,
        }),
      });
      if (!controller.signal.aborted) setResult({ ...response, base });
    } catch (e) {
      if (!controller.signal.aborted) setError(e);
    } finally {
      if (request.current === controller) {
        request.current = null;
        setBusy(false);
      }
    }
  };
  return (
    <div className="local-review-form">
      <p className="field-note">{t("live.reviewARoomAndAdjacentWalls")}</p>
      <ModelFields models={models} idPrefix={`local-${job.id}`} />
      <label className="field">
        {t("live.whatShouldWeCheck")}
        <textarea
          value={notes}
          onChange={(e) => setNotes(limitText(e.target.value, 1500))}
          placeholder={t("live.exampleThisWallNeedsAWindow")}
        />
      </label>
      <button
        className="secondary-button"
        disabled={busy || !models.selected || target?.edit_locked}
        onClick={run}
      >
        {busy ? t("live.reviewingSelection") : t("live.reviewSelectionWithAi")}
      </button>
      {busy && (
        <button
          className="text-button"
          onClick={() => {
            request.current?.abort();
            request.current = null;
            setBusy(false);
          }}
        >
          {t("furnishing.cancelWait")}
        </button>
      )}
      {error && (
        <p className="field-error" role="alert">
          {displayApiError(error, t)}
        </p>
      )}
      {result && (
        <div aria-live="polite">
          <p>{result.summary}</p>
          {[...result.changes, ...result.issues].map((issue, index) => (
            <button
              className="review-issue"
              key={index}
              onClick={() => onLocate(issue.target_type, issue.target_id)}
            >
              {index < result.changes.length
                ? t("live.suggestions")
                : t("live.needsReview")}{" "}
              · {issue.text}
              <small>
                {t("editor.locate")} {issue.target_id}
              </small>
            </button>
          ))}
          {stale && (
            <p className="field-error">
              {t("live.theDraftHasChangedReviewAgain")}
            </p>
          )}
          {!!result.changes.length && (
            <button
              className="primary-button"
              disabled={stale || busy}
              onClick={() => {
                if (result.base !== JSON.stringify(latest.current)) return;
                onApply({ ...latest.current, layout: result.layout });
                setResult(null);
              }}
            >
              {t("live.applyCheckedLocalSuggestions")}
            </button>
          )}
        </div>
      )}
    </div>
  );
}

export default function LocalReview(props) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  return (
    <details
      className="local-review"
      open={open}
      onToggle={(e) => setOpen(e.currentTarget.open)}
    >
      <summary>{t("live.aiAreaReview")}</summary>
      {open && <ReviewForm {...props} />}
    </details>
  );
}
