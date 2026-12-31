import { limitText } from "../text.js";
import { displayApiError, localError, responseError } from "../apiErrors.js";
import { useTranslation } from "react-i18next";
import { i18n } from "../i18n/index.js";
import { Paintbrush, Sparkles } from "lucide-react";
import ImageCompare from "../components/ImageCompare.jsx";
import { useCallback, useEffect, useReducer, useRef, useState } from "react";
import { surfaceHistory, surfacePixelKey } from "./surfaceHistory.js";
import { materialLabel } from "../materials/labels.js";
import { materials, materialCategories } from "../catalog.js";
import { api } from "../api.js";
import {
  loadCustomTextures,
  useCustomTextures,
} from "../materials/customTextures.js";
import MaterialSample from "../components/MaterialSample.jsx";
import SurfacePainter from "./SurfacePainter.jsx";
import SurfaceAiCreator from "./SurfaceAiCreator.jsx";
import SurfacePreview from "./SurfacePreview.jsx";
import Modal from "../components/Modal.jsx";
import { readArtwork } from "./paintTools.js";
import {
  SURFACE_MODES,
  MODE_LABELS,
  restoreSurfaces,
  sourceRecipe,
  surfaceSaveReason,
} from "./surfaceWorkspace.js";
import "./surfaceStudio.css";

const readJson = (key) => {
  try {
    return JSON.parse(localStorage.getItem(key));
  } catch {
    return null;
  }
};
const dataUrl = (blob) =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () =>
      reject(localError("surfaces.couldNotReadTheBaseImage"));
    reader.readAsDataURL(blob);
  });

export default function SurfaceStudio({ category, onLibrary, onApply }) {
  const { t } = useTranslation();
  useCustomTextures();
  const label = category === "walls" ? t("diy.wall") : t("diy.floor");
  const bases = materials.filter(
    (m) =>
      materialCategories[category].includes(m.id) &&
      !m.id.startsWith("texture:"),
  );
  const [initial] = useState(() =>
    restoreSurfaces(
      category,
      bases,
      readJson(`surface-workspace:v2:${category}`),
    ),
  );
  const [mode, setMode] = useState(initial.mode);
  const [history, dispatchHistory] = useReducer(surfaceHistory, {
    present: initial.drafts,
    past: [],
    future: [],
    time: 0,
  });
  const drafts = history.present;
  const setDrafts = useCallback(
    (value, group) =>
      dispatchHistory({ type: "set", value, group, time: Date.now() }),
    [],
  );
  const draft = drafts[mode];
  const pixelKey = surfacePixelKey(draft);
  const [paintVisited, setPaintVisited] = useState(initial.mode === "draw"),
    [paintSeed, setPaintSeed] = useState(null);
  const [paintImage, setPaintImage] = useState(""),
    [paintStatus, setPaintStatus] = useState("loading"),
    [paintError, setPaintError] = useState("");
  const [paintRetry, setPaintRetry] = useState(0),
    [paintSession, setPaintSession] = useState(0),
    [aiSelection, setAiSelection] = useState(null);
  const [preview, setPreview] = useState(""),
    [previewBusy, setPreviewBusy] = useState(false),
    [previewError, setPreviewError] = useState("");
  const [previewRetry, setPreviewRetry] = useState(0),
    [tileView, setTileView] = useState(false);
  const [busy, setBusy] = useState(false),
    [uploading, setUploading] = useState(false),
    [error, setError] = useState("");
  const [saved, setSaved] = useState(null),
    [pendingSeed, setPendingSeed] = useState(null);
  const [preparingPaint, setPreparingPaint] = useState(false),
    [continueError, setContinueError] = useState("");
  const paintTransfer = useRef(false),
    paintPanel = useRef(null),
    paintIntent = useRef(0);
  const [storageError, setStorageError] = useState("");
  const snapshotRef = useRef(null);
  const importPicker = useRef(null),
    appliedAiJob = useRef(readJson(`surface-ai-applied:${category}`)),
    saveLock = useRef(false),
    latestPaint = useRef(""),
    mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const own = materials.filter(
    (m) => m.recipe?.category === category && materialCategories[category].includes(m.id),
  );
  const hasSource =
    !!draft.base_id &&
    (mode !== "ai" || aiSelection?.result?.id === draft.base_id);
  const saveReason = surfaceSaveReason({
    hasSource,
    mode,
    paintStatus,
    previewBusy,
    previewError,
    name: draft.name,
    busy: busy || uploading,
  });
  const selectMode = (next) => {
    if (next !== mode) dispatchHistory({ type: "reset" });
    paintIntent.current++;
    setMode(next);
    setError("");
    if (next === "draw") setPaintVisited(true);
  };
  const change = (patch) =>
    setDrafts(
      (all) => ({ ...all, [mode]: { ...all[mode], ...patch } }),
      `${mode}:${Object.keys(patch).sort().join(",")}`,
    );
  const receivePaint = (image) => {
    if (latestPaint.current === image) return;
    latestPaint.current = image;
    setPaintImage(image);
    setPaintStatus("pending");
    setPaintError("");
  };
  useEffect(() => {
    try {
      localStorage.setItem(
        `surface-workspace:v2:${category}`,
        JSON.stringify({ mode, drafts }),
      );
      setStorageError("");
    } catch {
      setStorageError({ localKey: "surfaces.materialSettingsCouldNotBeSaved" });
    }
  }, [category, mode, drafts]);

  // 手绘独立同步；其他页签始终可继续使用。取消旧请求，防止慢响应覆盖新笔画。
  useEffect(() => {
    if (!paintImage) return;
    let live = true;
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      setPaintStatus("syncing");
      try {
        const blob = await paintImage;
        if (!live || latestPaint.current !== paintImage) return;
        const form = new FormData();
        form.append("file", blob, t("surfaces.handDrawnPng"));
        form.append("category", category);
        form.append("origin", "draw");
        const source = await api("/materials/source", {
          method: "POST",
          body: form,
          signal: controller.signal,
        });
        if (!live || latestPaint.current !== paintImage) return;
        setDrafts((all) => ({
          ...all,
          draw: sourceRecipe(all.draw, source, false),
        }));
        setPaintStatus("ready");
        setPaintError("");
      } catch (e) {
        if (live) {
          setPaintStatus("failed");
          setPaintError(e);
        }
      }
    }, 350);
    return () => {
      live = false;
      clearTimeout(timer);
      controller.abort();
    };
  }, [paintImage, paintRetry, category]);

  useEffect(() => {
    if (!hasSource) {
      setPreview("");
      setPreviewError("");
      setPreviewBusy(false);
      return;
    }
    const controller = new AbortController();
    let url;
    setPreviewBusy(true);
    setPreviewError("");
    const timer = setTimeout(async () => {
      try {
        const response = await guardedFetch("/api/materials/preview", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            ...JSON.parse(pixelKey),
            name: t("surfaces.materialPreview"),
            origin: "preset",
          }),
          signal: controller.signal,
        });
        if (!response.ok) {
          const body = await response.json().catch(() => ({}));
          if (!body?.detail && !body?.error_code && !body?.issues)
            throw localError("surfaces.previewFailedTryAgain");
          throw responseError(body, response.status);
        }
        const blob = await response.blob();
        if (controller.signal.aborted) return;
        url = URL.createObjectURL(blob);
        setPreview(url);
        setPreviewBusy(false);
      } catch (e) {
        if (!controller.signal.aborted) {
          setPreviewError(e);
          setPreviewBusy(false);
        }
      }
    }, 200);
    return () => {
      clearTimeout(timer);
      controller.abort();
      if (url) URL.revokeObjectURL(url);
    };
  }, [pixelKey, hasSource, previewRetry]);

  const onAiSelection = (job) => {
    setAiSelection(job);
    if (!job?.result) return;
    if (appliedAiJob.current === job.id) return;
    const previousJob = appliedAiJob.current;
    appliedAiJob.current = job.id;
    try {
      localStorage.setItem(
        `surface-ai-applied:${category}`,
        JSON.stringify(job.id),
      );
    } catch {}
    setDrafts((all) =>
      !previousJob && all.ai.base_id === job.result.id
        ? all
        : {
            ...all,
            ai: {
              ...sourceRecipe(all.ai, job.result),
              roughness: job.result.roughness ?? 0.8,
              name:
                job.result.parameters?.name ||
                `${limitText(job.prompt, 34)} · ${label}`,
            },
          },
    );
  };
  const save = async (event, apply = false) => {
    event?.preventDefault();
    if (saveLock.current || saveReason) return;
    if (currentSaved) {
      if (apply) onApply?.(saved);
      return;
    }
    const snapshot = { ...draft },
      currentMode = mode;
    saveLock.current = true;
    setBusy(true);
    setError("");
    try {
      const result = await api("/materials/design", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(snapshot),
      });
      await loadCustomTextures(true);
      if (mounted.current) {
        setSaved({
          ...result,
          mode: currentMode,
          signature: JSON.stringify(snapshot),
        });
        if (apply) onApply?.(result);
      }
    } catch (e) {
      if (mounted.current) setError(e);
    } finally {
      if (mounted.current) setBusy(false);
      saveLock.current = false;
    }
  };
  const openSaved = (material) => {
    // 保存后的 PNG 包含全部像素，恢复项目包时也不依赖原始底图。
    setDrafts((all) => ({
      ...all,
      preset: {
        ...material.recipe,
        base_id: material.id,
        color: "#ffffff",
        repeat: 1,
        rotation: 0,
      },
    }));
    selectMode("preset");
  };
  const importSource = async (file) => {
    if (!file) return;
    setUploading(true);
    setError("");
    try {
      const form = new FormData();
      form.append("file", file);
      form.append("category", category);
      form.append("origin", "upload");
      const source = await api("/materials/source", {
        method: "POST",
        body: form,
      });
      if (!mounted.current) return;
      setDrafts((all) => ({
        ...all,
        upload: {
          ...sourceRecipe(all.upload, source),
          name:
            limitText(file.name.replace(/\.[^.]+$/, ""), 60) ||
            t("surfaces.myTexture", { surface: label }),
        },
      }));
      selectMode("upload");
    } catch (e) {
      if (mounted.current) setError(e);
    } finally {
      if (mounted.current) setUploading(false);
    }
  };
  const startPainting = (seed) => {
    setDrafts((all) => ({
      ...all,
      draw: {
        ...seed.recipe,
        base_id: "",
        origin: "draw",
        color: "#ffffff",
        repeat: 1,
        rotation: 0,
      },
    }));
    latestPaint.current = "";
    setPaintImage("");
    setPaintStatus("loading");
    setPaintSeed({ url: seed.url, nonce: crypto.randomUUID() });
    setPendingSeed(null);
    selectMode("draw");
    requestAnimationFrame(() => {
      paintPanel.current?.scrollIntoView({
        block: "nearest",
        behavior: "smooth",
      });
      paintPanel.current?.focus({ preventScroll: true });
    });
  };
  const continuePainting = async () => {
    if (!preview || previewBusy || paintTransfer.current) return;
    paintTransfer.current = true;
    const intent = ++paintIntent.current;
    setPreparingPaint(true);
    setContinueError("");
    const snapshot = { ...draft };
    try {
      const seed = {
        url: await dataUrl(await (await fetch(preview)).blob()),
        recipe: snapshot,
      };
      const previous = await readArtwork(category);
      if (!mounted.current || intent !== paintIntent.current) return;
      if (previous?.image || paintImage) setPendingSeed(seed);
      else startPainting(seed);
    } catch (e) {
      if (mounted.current) setContinueError(e);
    } finally {
      paintTransfer.current = false;
      if (mounted.current) setPreparingPaint(false);
    }
  };
  const currentSaved =
    hasSource &&
    saved?.mode === mode &&
    saved.signature === JSON.stringify(draft);
  return (
    <section className="surface-studio">
      <header>
        <h1>{label} DIY</h1>
        <div className="surface-save-actions">
          <button onClick={onLibrary}>{t("surfaces.viewLibrary")}</button>
          {onApply && (
            <button
              type="button"
              disabled={!!saveReason}
              onClick={() => (currentSaved ? onApply(saved) : save(null, true))}
            >
              {currentSaved
                ? t("surfaces.choosePlacement")
                : t("surfaces.saveAndPlace")}
            </button>
          )}
          <button
            form="surface-design-form"
            type="submit"
            className="primary-button"
            disabled={!!saveReason || currentSaved}
            title={saveReason || t("surfaces.savePreviewedMaterial")}
          >
            {busy
              ? t("surfaces.saving")
              : currentSaved
                ? t("diy.savedToLibrary")
                : t("surfaces.saveAsNewMaterial")}
          </button>
        </div>
      </header>
      {error && <p role="alert">{displayApiError(error, t)}</p>}
      {storageError && <p role="status">{displayApiError(storageError, t)}</p>}
      {currentSaved && (
        <p role="status">{t("surfaces.savedMaterial", { name: saved.name })}</p>
      )}
      <div className="surface-workflow-bar">
        <div
          className="surface-creation-modes"
          role="tablist"
          aria-label={t("surfaces.materialCreationMethod")}
        >
          {SURFACE_MODES.map((id) => (
            <button
              key={id}
              role="tab"
              aria-selected={mode === id}
              onClick={() => selectMode(id)}
            >
              {MODE_LABELS[id]}
            </button>
          ))}
        </div>
      </div>
      <input
        hidden
        type="file"
        ref={importPicker}
        accept="image/png,image/jpeg,image/webp"
        onChange={(e) => {
          void importSource(e.target.files?.[0]);
          e.target.value = "";
        }}
      />
      {pendingSeed && (
        <Modal
          title={t("surfaces.drawOnThisMaterial")}
          className="surface-replace-dialog"
          onClose={() => setPendingSeed(null)}
        >
          <p>{t("surfaces.thisReplacesYourDrawingDraftFor")}</p>
          <div className="surface-replace-actions">
            <button
              type="button"
              className="secondary-button"
              onClick={() => setPendingSeed(null)}
            >
              {t("surfaces.keepCanvas")}
            </button>
            <button
              type="button"
              className="primary-button"
              onClick={() => startPainting(pendingSeed)}
            >
              {t("surfaces.useNewBase")}
            </button>
          </div>
        </Modal>
      )}
      <div className={`surface-studio-layout creation-${mode}`}>
        {mode === "preset" && (
          <aside className="surface-base-list">
            <h2>{t("surfaces.startWithASample")}</h2>
            <div className="surface-base-grid">
              {bases.map((m) => (
                <button
                  key={m.id}
                  disabled={busy}
                  aria-pressed={draft.base_id === m.id}
                  onClick={() =>
                    change({
                      name: t("surfaces.custom", {
                        name: materialLabel(m, i18n.language).name,
                      }),
                      origin: "preset",
                      base_id: m.id,
                      color: m.color,
                      roughness: m.roughness ?? 0.8,
                      optics: m.optics ?? null,
                      repeat: 1,
                      rotation: 0,
                    })
                  }
                >
                  <MaterialSample material={m} />
                  <strong>{materialLabel(m, i18n.language).name}</strong>
                  <small>{materialLabel(m, i18n.language).family}</small>
                </button>
              ))}
            </div>
          </aside>
        )}
        {paintVisited && (
          <div
            className="surface-creation-panel"
            ref={paintPanel}
            tabIndex={-1}
            hidden={mode !== "draw"}
          >
            <h2>{t("surfaces.drawATexture")}</h2>
            <p className="field-note">
              {t("surfaces.theCanvasSyncsAutomaticallyAdjustProperties")}
            </p>
            <SurfacePainter
              key={paintSession}
              category={category}
              seed={paintSeed}
              onPreview={receivePaint}
              onError={(message) => {
                setPaintStatus("failed");
                setPaintError(message);
              }}
              disabled={busy}
            />
            <p role="status" className="surface-sync-status">
              {paintStatus === "ready"
                ? t("surfaces.canvasSynced")
                : paintStatus === "failed"
                  ? displayApiError(paintError, t)
                  : t("surfaces.syncingCanvas")}
              {paintStatus === "failed" && (
                <button
                  onClick={() => {
                    setPaintStatus("pending");
                    setPaintRetry((n) => n + 1);
                    if (!paintImage) setPaintSession((n) => n + 1);
                  }}
                >
                  {t("surfaces.retrySync")}
                </button>
              )}
            </p>
          </div>
        )}
        <div className="surface-creation-panel" hidden={mode !== "ai"}>
          <h2>{t("surfaces.describeSurface", { surface: label })}</h2>
          <SurfaceAiCreator category={category} onSelection={onAiSelection} />
        </div>
        {mode === "upload" && (
          <div className="surface-creation-panel surface-upload-panel">
            <h2>{t("surfaces.uploadTexture")}</h2>
            <p>{t("surfaces.useYourOwnTextureScanOr")}</p>
            <button
              className="primary-button"
              disabled={uploading || busy}
              onClick={() => importPicker.current.click()}
            >
              {uploading
                ? t("surfaces.importing")
                : draft.base_id
                  ? t("surfaces.changeImage")
                  : t("surfaces.chooseImage")}
            </button>
            <small>
              {t("surfaces.pngJpgWebpUpTo10")}
              <br />
              {t("surfaces.croppedToACenteredSquareTransparent")}
            </small>
            {draft.base_id && <p>{t("surfaces.importedAdjustAndSaveOnThe")}</p>}
          </div>
        )}
        <div
          className="surface-design-preview"
          aria-busy={
            previewBusy || (mode === "draw" && paintStatus !== "ready")
          }
        >
          <div className="surface-preview-heading">
            <strong>
              {MODE_LABELS[mode]} {t("surfaces.preview")}
            </strong>
            {hasSource && (
              <button
                onClick={() => setTileView(!tileView)}
                aria-pressed={tileView}
              >
                {tileView ? t("surfaces.value3DView") : t("surfaces.tiling")}
              </button>
            )}
          </div>
          {hasSource ? (
            <>
              <div className="surface-preview-stage">
                {tileView ? (
                  <div
                    className="surface-tile-check"
                    role="img"
                    aria-label={t("surfaces.value33TilingCheck")}
                    style={{ backgroundImage: `url(${preview})` }}
                  />
                ) : (
                  <SurfacePreview
                    snapshotRef={snapshotRef}
                    url={preview}
                    roughness={draft.roughness}
                    optics={draft.optics}
                    category={category}
                  />
                )}{" "}
                {(previewBusy ||
                  (mode === "draw" && paintStatus !== "ready")) && (
                  <span className="surface-preview-loading">
                    {t("surfaces.updatingMaterial")}
                  </span>
                )}
              </div>
              {!tileView && (
                <ImageCompare
                  title={t("surfaces.compareTextureAndTiling")}
                  sources={[preview]}
                  sourceLabel={t("surfaces.currentTexture")}
                  result={() => snapshotRef.current?.()}
                  resultLabel={t("surfaces.value3DTilingPreview")}
                  disabled={previewBusy || !!previewError}
                />
              )}
              {draft.base_id.startsWith("source:") && (
                <ImageCompare
                  title={t("surfaces.compareOriginalAndCurrentTextures")}
                  sources={[
                    `/api/materials/sources/${draft.base_id.slice(7)}.png`,
                  ]}
                  sourceLabel={t("surfaces.originalTexture")}
                  result={preview}
                  resultLabel={t("surfaces.adjustedTexture")}
                  disabled={previewBusy || !!previewError}
                />
              )}
              <h2>
                {draft.name || t("surfaces.myMaterial", { surface: label })}
              </h2>
              <small>{t("surfaces.dragToRotateScrollToZoom")}</small>
              {draft.optics?.transmission > 0 && (
                <small>{t("surfaces.theColorPanelsBehindShowLight")}</small>
              )}
              {mode !== "draw" && (
                <button
                  className="surface-continue-paint"
                  type="button"
                  aria-busy={preparingPaint}
                  title={
                    previewBusy
                      ? t("surfaces.updatingMaterialPreviewPleaseWait")
                      : !preview
                        ? t("surfaces.generateAPreviewFirst")
                        : t("surfaces.drawOnTheCurrentPreview")
                  }
                  disabled={
                    !preview ||
                    previewBusy ||
                    !!previewError ||
                    busy ||
                    preparingPaint
                  }
                  onClick={continuePainting}
                >
                  {preparingPaint
                    ? t("surfaces.preparingCanvas")
                    : t("surfaces.drawOnThis")}
                </button>
              )}
              {continueError && (
                <p role="alert" className="surface-continue-error">
                  {t("surfaces.cannotStartDrawingMaterialRetainedTry", {
                    reason: displayApiError(continueError, t),
                  })}
                </p>
              )}
            </>
          ) : (
            <div className="surface-preview-empty">
              <span aria-hidden="true">
                {mode === "ai" ? (
                  <Sparkles size={30} />
                ) : (
                  <Paintbrush size={30} />
                )}
              </span>
              <h2>
                {mode === "ai"
                  ? aiSelection?.status === "running" ||
                    aiSelection?.status === "queued"
                    ? t("surfaces.generatingMaterial")
                    : t("surfaces.startWithATextureIdea")
                  : mode === "draw"
                    ? t("surfaces.preparingCanvasLabel")
                    : t("surfaces.uploadATexture")}
              </h2>
              <p>
                {mode === "ai"
                  ? t("surfaces.describeTheMaterialOnTheLeft")
                  : mode === "draw"
                    ? t("surfaces.strokesSyncHereAutomatically")
                    : t("surfaces.importToPreview3DTiling")}
              </p>
            </div>
          )}
          {previewError && (
            <p role="alert">
              {displayApiError(previewError, t)}
              <button onClick={() => setPreviewRetry((n) => n + 1)}>
                {t("surfaces.retryPreview")}
              </button>
            </p>
          )}
        </div>
        <form
          id="surface-design-form"
          className="surface-design-controls"
          onSubmit={save}
        >
          <h2>{t("surfaces.materialProperties")}</h2>
          <div className="surface-history-actions">
            <button
              type="button"
              disabled={busy || !history.past.length}
              onClick={() => dispatchHistory({ type: "undo" })}
            >
              {t("surfaces.undoPropertyChanges")}
            </button>
            <button
              type="button"
              disabled={busy || !history.future.length}
              onClick={() => dispatchHistory({ type: "redo" })}
            >
              {t("surfaces.redo")}
            </button>
          </div>
          <fieldset disabled={busy}>
            <label>
              {t("surfaces.materialName")}
              <input
                aria-label={t("surfaces.materialName")}
                required
                value={draft.name}
                onChange={(e) => change({ name: limitText(e.target.value, 60) })}
              />
            </label>
            <label>
              {t("surfaces.surfaceGloss")}
              <select
                aria-label={t("surfaces.surfaceGloss")}
                value={draft.roughness}
                onChange={(e) => change({ roughness: Number(e.target.value) })}
              >
                {[...new Set([0.03, 0.25, 0.45, 0.8, 0.95, draft.roughness])]
                  .sort()
                  .map((n) => (
                    <option key={n} value={n}>
                      {{
                        0.03: t("surfaces.highGloss"),
                        0.25: t("surfaces.glossy"),
                        0.45: t("surfaces.satin"),
                        0.8: t("surfaces.matte"),
                        0.95: t("surfaces.frosted"),
                      }[n] || t("surfaces.customLabel", { roughness: n })}
                    </option>
                  ))}
              </select>
            </label>
            <label>
              {t("surfaces.textureDensity")} {draft.repeat}{" "}
              {t("surfaces.factor")}
              <input
                aria-label={t("surfaces.textureDensityLabel")}
                type="range"
                min="1"
                max="6"
                step="1"
                value={draft.repeat}
                onChange={(e) => change({ repeat: Number(e.target.value) })}
              />
            </label>
            <label>
              {t("surfaces.layingDirection")}
              <select
                aria-label={t("surfaces.layingDirection")}
                value={draft.rotation}
                onChange={(e) => change({ rotation: Number(e.target.value) })}
              >
                {[0, 90, 180, 270].map((n) => (
                  <option key={n} value={n}>
                    {n}°
                  </option>
                ))}
              </select>
            </label>
            <label>
              {t("surfaces.opticalEffects")}
              <select
                aria-label={t("surfaces.opticalEffects")}
                value={
                  draft.optics?.transmission > 0
                    ? "glass"
                    : draft.optics?.metalness > 0.5
                      ? "metal"
                      : "solid"
                }
                onChange={(e) =>
                  change(
                    e.target.value === "glass"
                      ? {
                          optics: {
                            transmission: 0.95,
                            metalness: 0,
                            ior: 1.5,
                            thickness: 0.01,
                          },
                          roughness: 0.03,
                        }
                      : e.target.value === "metal"
                        ? {
                            optics: {
                              transmission: 0,
                              metalness: 1,
                              ior: 1.5,
                              thickness: 0.01,
                            },
                            roughness: 0.2,
                          }
                        : { optics: null },
                  )
                }
              >
                <option value="solid">{t("surfaces.opaqueFinish")}</option>
                <option value="glass">{t("surfaces.glassTransmission")}</option>
                <option value="metal">{t("surfaces.metalReflection")}</option>
              </select>
            </label>
            {draft.optics && (
              <details open className="surface-optical-controls">
                <summary>{t("surfaces.opticalSettings")}</summary>
                {[
                  ["transmission", t("surfaces.transmission"), 0, 1, 0.01],
                  ["metalness", t("surfaces.metallic"), 0, 1, 0.01],
                  ["ior", t("surfaces.indexOfRefraction"), 1, 2.5, 0.01],
                  ["thickness", t("surfaces.opticalThicknessM"), 0, 0.5, 0.001],
                ].map(([key, title, min, max, step]) => (
                  <label key={key}>
                    {title} · {draft.optics[key]}
                    <input
                      type="range"
                      aria-label={title}
                      min={min}
                      max={max}
                      step={step}
                      value={draft.optics[key]}
                      onChange={(e) =>
                        change({
                          optics: {
                            ...draft.optics,
                            [key]: Number(e.target.value),
                          },
                        })
                      }
                    />
                  </label>
                ))}
                <small>
                  {t("surfaces.opticalThicknessAffectsRenderingOnlyWall")}
                </small>
              </details>
            )}
            <details className="surface-tint-options">
              <summary>{t("surfaces.optionalTint")}</summary>
              <label>
                {t("surfaces.baseColor")}
                <input
                  aria-label={t("surfaces.baseColor")}
                  type="color"
                  value={draft.color}
                  onInput={(e) => change({ color: e.target.value })}
                  onChange={(e) => change({ color: e.target.value })}
                />
                <small>
                  {t("surfaces.whitePreservesTheOriginalOtherColors")}
                </small>
              </label>
              <button
                type="button"
                onClick={() => change({ color: "#ffffff" })}
              >
                {t("surfaces.resetColor")}
              </button>
            </details>
          </fieldset>
          <p className="surface-save-hint">
            {saveReason || t("surfaces.saveToUseInGenerationAnd")}
          </p>
          <small>{t("surfaces.useSaveAtTheTopWhen")}</small>
        </form>
      </div>
      <section className="surface-saved">
        <h2>
          {t("surfaces.myMaterials", { surface: label })} {own.length}
        </h2>
        <p>{t("surfaces.selectAnAssetToEditAnd")}</p>
        <div className="surface-base-grid">
          {own.map((m) => (
            <button key={m.id} disabled={busy} onClick={() => openSaved(m)}>
              <MaterialSample material={m} />
              <strong>{materialLabel(m, i18n.language).name}</strong>
              <small>
                {materialLabel(m, i18n.language).finish} · {m.recipe.repeat} {t("surfaces.texture")}
              </small>
            </button>
          ))}
        </div>
        {!own.length && <p>{t("surfaces.noSavedMaterialsYetMakeYour")}</p>}
      </section>
    </section>
  );
}
import { guardedFetch } from "../connectionGuard.js";
