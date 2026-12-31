import { furnitureName } from "../library/furnitureName.js";
import { limitText } from "../text.js";
import { diagnosticList, displayApiError } from "../apiErrors.js";
import { useTranslation } from "react-i18next";
import { useEffect, useRef, useState, useMemo } from "react";
import { Sparkles } from "lucide-react";
import { api } from "../api.js";
import { useModels } from "../hooks/useModels.js";
import ModelFields from "../components/ModelFields.jsx";

function EditForm({ job, document, item, onPreview, onApply }) {
  const { t } = useTranslation();
  const models = useModels({
    initialModel: job.options?.model,
    initialEffort: job.options?.reasoning_effort,
    requiresImage: false,
  });
  const [notes, setNotes] = useState(""),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [result, setResult] = useState(null),
    [previewing, setPreviewing] = useState(false);
  const request = useRef(null),
    latest = useRef(document),
    preview = useRef(onPreview);
  latest.current = document;
  preview.current = onPreview;
  useEffect(
    () => () => {
      request.current?.abort();
      preview.current(null);
    },
    [],
  );
  const base = useMemo(() => JSON.stringify(document), [document]),
    stale = !!result && result.base !== base;
  useEffect(() => {
    if (stale) {
      preview.current(null);
      setPreviewing(false);
    }
  }, [stale]);
  const proposalDocument = () => ({
    ...document,
    furniture: {
      ...document.furniture,
      items: document.furniture.items.map((f) =>
        f.edit_id === item.edit_id ? result.item : f,
      ),
    },
  });
  const run = async () => {
    if (request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setBusy(true);
    setError("");
    setResult(null);
    setPreviewing(false);
    onPreview(null);
    try {
      const response = await api(`/jobs/${job.id}/furniture-proposal`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: controller.signal,
        timeoutMs: 190000,
        body: JSON.stringify({
          ...document,
          name: t("furnishing.furnitureSuggestion"),
          target_id: item.edit_id,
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
    <div className="furniture-ai-form">
      <p>
        {t("furnishing.adjustOnly")}
        {furnitureName(item) || t("furnishing.selectedFurniture")}
        {t("furnishing.previewBeforeApplyingTheStructureAnd")}
      </p>
      <textarea
        aria-label={t("furnishing.furnitureEditRequest")}
        placeholder={t("furnishing.forExampleUseASmallerTwo")}
        value={notes}
        onChange={(e) => setNotes(limitText(e.target.value, 1500))}
      />
      <details className="inspector-group">
        <summary>{t("furnishing.modelSettings")}</summary>
        <ModelFields models={models} idPrefix={`furniture-ai-${job.id}`} />
      </details>
      <button
        type="button"
        className="secondary-button"
        disabled={busy || !notes.trim() || !models.selected || item.edit_locked}
        onClick={run}
      >
        {busy
          ? t("furnishing.preparingSuggestion")
          : t("furnishing.suggestAnEdit")}
      </button>
      {busy && (
        <button type="button" onClick={() => request.current?.abort()}>
          {t("furnishing.cancelWait")}
        </button>
      )}
      {error && <p role="alert">{displayApiError(error, t)}</p>}
      {result && (
        <div>
          <p>{result.summary}</p>
          {diagnosticList(result, "warnings", t).map((text, i) => (
            <p key={i}>
              {t("furnishing.placementNote")} {text}
            </p>
          ))}
          {stale && (
            <p role="status">
              {t("furnishing.theDesignHasChangedRequestAnother")}
            </p>
          )}
          <button
            type="button"
            disabled={stale || busy}
            onClick={() => {
              onPreview(previewing ? null : proposalDocument());
              setPreviewing((v) => !v);
            }}
          >
            {previewing
              ? t("furnishing.backToOriginal")
              : t("furnishing.previewOnCanvas")}
          </button>
          <button
            type="button"
            className="primary-button"
            disabled={stale || busy}
            onClick={() => {
              if (result.base !== JSON.stringify(latest.current)) return;
              const accepted = onApply(proposalDocument());
              if (accepted === true) {
                onPreview(null);
                setPreviewing(false);
                setResult(null);
              } else
                setError(
                  typeof accepted === "string"
                    ? accepted
                    : {
                        localKey:
                          "furnishing.finishTheCurrentOperationBeforeApplying",
                      },
                );
            }}
          >
            {t("furnishing.applySuggestionUndoable")}
          </button>
        </div>
      )}
    </div>
  );
}

export default function FurnitureAiEdit(props) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  return (
    <details
      className="inspector-group furniture-ai-edit"
      open={open}
      onToggle={(e) => setOpen(e.currentTarget.open)}
    >
      <summary>
        <Sparkles size={15} aria-hidden="true" />
        {t("furnishing.describeOneChangeToThisItem")}
      </summary>
      {open && <EditForm {...props} />}
    </details>
  );
}
