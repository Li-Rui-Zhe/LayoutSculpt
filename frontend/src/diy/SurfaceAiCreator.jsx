import { limitText, textLength } from "../text.js";
import { displayApiError } from "../apiErrors.js";
import { useTranslation } from "react-i18next";
import { localizedLabels } from "../i18n/index.js";
import { useEffect, useRef, useState } from "react";
import { api } from "../api.js";
import { useModels } from "../hooks/useModels.js";
import ModelFields from "../components/ModelFields.jsx";

const active = (job) => ["queued", "running"].includes(job?.status);
const labels = localizedLabels({
  queued: "surfaces.queued",
  running: "surfaces.generating",
  succeeded: "surfaces.completed",
  failed: "surfaces.generationFailed",
  cancelled: "surfaces.canceled",
});

export default function SurfaceAiCreator({ category, onSelection }) {
  const { t } = useTranslation();
  const models = useModels({ requiresImage: false });
  const [prompt, setPrompt] = useState(() => {
    try {
      const stored = JSON.parse(
        localStorage.getItem(`surface-prompts:v3:${category}`) || "null",
      );
      return typeof stored?.parametric === "string"
        ? stored.parametric
        : localStorage.getItem(`surface-prompt:${category}`) || "";
    } catch {
      return "";
    }
  });
  const [jobs, setJobs] = useState([]),
    [selected, setSelected] = useState(null),
    [revision, setRevision] = useState(0);
  const [before, setBefore] = useState(null),
    [historyBusy, setHistoryBusy] = useState(false);
  const generatedHere = useRef(new Set());
  const historyStarted = useRef(false),
    historyLock = useRef(false);
  const mergeJobs = (previous, items) =>
    [
      ...new Map(
        [...previous, ...items].map((item) => [item.id, item]),
      ).values(),
    ].sort(
      (a, b) =>
        b.created_at.localeCompare(a.created_at) || b.id.localeCompare(a.id),
    );
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [networkError, setNetworkError] = useState("");
  const lock = useRef(false),
    mounted = useRef(true),
    callback = useRef(onSelection);
  callback.current = onSelection;
  const visibleJobs = jobs.filter((j) => j.method === "parametric");
  const job = visibleJobs.find((j) => j.id === selected) || visibleJobs[0];
  const running = jobs.find(active);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  useEffect(() => {
    try {
      localStorage.setItem(
        `surface-prompts:v3:${category}`,
        JSON.stringify({ parametric: prompt }),
      );
    } catch {}
  }, [category, prompt]);
  useEffect(() => {
    callback.current(job || null);
  }, [job?.id, job?.status, job?.result?.id]);
  useEffect(() => {
    let live = true,
      timer;
    const controller = new AbortController();
    const poll = async () => {
      try {
        const list = await api(`/materials/generations?category=${category}`, {
          signal: controller.signal,
        });
        if (live) {
          setJobs((old) => mergeJobs(old, list.items));
          if (!historyStarted.current) setBefore(list.next_cursor);
          setNetworkError("");
          timer = setTimeout(poll, list.items.some(active) ? 1500 : 8000);
        }
      } catch (e) {
        if (live) {
          setNetworkError(e);
          timer = setTimeout(poll, 8000);
        }
      }
    };
    void poll();
    return () => {
      live = false;
      controller.abort();
      clearTimeout(timer);
    };
  }, [category, revision]);
  const loadMore = async () => {
    if (!before || historyLock.current) return;
    historyLock.current = true;
    setHistoryBusy(true);
    try {
      const list = await api(
        `/materials/generations?category=${category}&before=${encodeURIComponent(before)}`,
      );
      if (!mounted.current) return;
      setJobs((old) => mergeJobs(old, list.items));
      setBefore(list.next_cursor);
      historyStarted.current = true;
      setNetworkError("");
    } catch (e) {
      if (mounted.current) setNetworkError(e);
    } finally {
      historyLock.current = false;
      if (mounted.current) setHistoryBusy(false);
    }
  };
  const generate = async (event) => {
    event.preventDefault();
    if (lock.current || running || !models.ready || textLength(prompt.trim()) < 3)
      return;
    lock.current = true;
    setBusy(true);
    setError("");
    try {
      const result = await api("/materials/generations", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          category,
          prompt: prompt.trim(),
          method: "parametric",
          model: models.model || null,
          reasoning_effort: models.effort || null,
        }),
      });
      if (!mounted.current) return;
      setJobs((list) => [result, ...list.filter((j) => j.id !== result.id)]);
      generatedHere.current.add(result.id);
      setSelected(result.id);
      setRevision((n) => n + 1);
    } catch (e) {
      if (mounted.current) {
        setError(e);
        setRevision((n) => n + 1);
      }
    } finally {
      lock.current = false;
      if (mounted.current) setBusy(false);
    }
  };
  const cancel = async () => {
    if (!running) return;
    try {
      const item = await api(`/materials/generations/${running.id}/cancel`, {
        method: "POST",
      });
      if (mounted.current) {
        setJobs((list) => list.map((j) => (j.id === item.id ? item : j)));
        setRevision((n) => n + 1);
      }
    } catch (e) {
      if (mounted.current) setError(e);
    }
  };
  const retry = async () => {
    if (lock.current || running || !job) return;
    lock.current = true;
    setBusy(true);
    setError("");
    try {
      const result = await api(`/materials/generations/${job.id}/retry`, {
        method: "POST",
      });
      if (mounted.current) {
        setJobs((list) => [result, ...list]);
        generatedHere.current.add(result.id);
        setSelected(result.id);
        setRevision((n) => n + 1);
      }
    } catch (e) {
      if (mounted.current) setError(e);
    } finally {
      lock.current = false;
      if (mounted.current) setBusy(false);
    }
  };
  return (
    <section
      className="surface-ai-creator"
      aria-label={t("surfaces.aiMaterialStudio")}
    >
      <p className="field-note">
        {t("surfaces.describeTheMaterialAndFeelFreely")}
      </p>
      <form onSubmit={generate}>
        <details>
          <summary>{t("surfaces.modelAndReasoningEffort")}</summary>
          <ModelFields
            models={models}
            purpose="diy"
            idPrefix={`surface-${category}`}
          />
        </details>
        <label className="surface-prompt-label">
          {t("surfaces.materialDescription")}
          <textarea
            aria-label={t("surfaces.aiMaterialDescription")}
            required
            minLength={3}
            value={prompt}
            onChange={(e) => setPrompt(limitText(e.target.value, 1500))}
            placeholder={
              category === "walls"
                ? t("surfaces.exampleTightlyWovenNaturalRattanWall")
                : t("surfaces.exampleBeigeWoolRugDenseShort")
            }
          />
        </label>
        <div className="surface-ai-examples">
          {(category === "walls"
            ? [
                t("surfaces.warmWhiteMatteLatexPaint"),
                t("surfaces.clearGlossyGlass"),
                t("surfaces.naturalLightRattanWall"),
              ]
            : [
                t("surfaces.beigeShortPileWoolRug"),
                t("surfaces.naturalCorkFlooring"),
                t("surfaces.lightOakHerringboneFloor"),
              ]
          ).map((text) => (
            <button key={text} type="button" onClick={() => setPrompt(text)}>
              {text}
            </button>
          ))}
        </div>
        <button
          className="primary-button surface-generate-button"
          type="submit"
          disabled={
            busy || !!running || !models.ready || textLength(prompt.trim()) < 3
          }
        >
          {busy
            ? t("renders.submitting")
            : running
              ? t("surfaces.generatingLabel")
              : t("surfaces.designMaterialWithAi")}
        </button>
        {textLength(prompt.trim()) < 3 && (
          <small>{t("surfaces.enterAtLeast3Characters")}</small>
        )}
      </form>
      <p className="surface-parametric-note">
        {t("surfaces.adjustColorTextureDensityGlossAnd")}
      </p>
      {error && <p role="alert">{displayApiError(error, t)}</p>}
      {networkError && <p role="alert">{displayApiError(networkError, t)}</p>}
      {running && (
        <div className="surface-ai-progress">
          <strong>{labels[running.status]}</strong>
          <p>{t("surfaces.thePreviewOpensAutomaticallyWhenReady")}</p>
          <button onClick={cancel}>{t("renders.cancelGeneration")}</button>
        </div>
      )}
      {job && !active(job) && (
        <div className="surface-ai-result">
          <strong>
            {job.status === "succeeded" && !generatedHere.current.has(job.id)
              ? t("surfaces.lastDesignRestored")
              : labels[job.status]}
          </strong>
          {["failed", "cancelled"].includes(job.status) && (
            <button disabled={busy || !!running} onClick={retry}>
              {t("diy.regenerateWithOriginalSettings")}
            </button>
          )}
          {job.result ? (
            <>
              <p>{t("surfaces.shownInThePreviewOnThe")}</p>
              {job.result.parameters && (
                <p>
                  {job.result.parameters.name} · {job.result.parameters.note}
                </p>
              )}
            </>
          ) : (
            <p role={job.error ? "alert" : undefined}>
              {job.error_code
                ? t("surfaceErrors." + job.error_code, { defaultValue: job.error })
                : displayApiError(
                    job.error || t("surfaces.editTheDescriptionToRegenerate"),
                    t,
                  )}
            </p>
          )}
        </div>
      )}
      {!!visibleJobs.length && (
        <details className="surface-ai-history">
          <summary>
            {t("surfaces.history")} {visibleJobs.length}
          </summary>
          {visibleJobs.map((item) => (
            <button
              key={item.id}
              aria-pressed={job?.id === item.id}
              onClick={() => setSelected(item.id)}
            >
              {labels[item.status]} · {item.prompt}
            </button>
          ))}
          {before && (
            <button disabled={historyBusy} onClick={loadMore}>
              {historyBusy
                ? t("surfaces.loading")
                : t("surfaces.loadEarlierRecords")}
            </button>
          )}
        </details>
      )}
    </section>
  );
}
