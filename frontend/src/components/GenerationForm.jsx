import { limitText } from "../text.js";
import { displayApiError } from "../apiErrors.js";
import { useTranslation } from "react-i18next";
import { InlineProgress } from "./LoadingProgress.jsx";
import { useEffect, useRef, useState } from "react";
import {
  UploadCloud,
  ArrowRight,
  Check,
  ClipboardCheck,
  Sparkles,
  FolderOpen,
  Box,
  Compass,
  ChevronDown,
  RotateCcw,
  X,
} from "lucide-react";
import { useModels } from "../hooks/useModels.js";
import ImagePreparation from "./ImagePreparation.jsx";
import FloorplanExamples from "./FloorplanExamples.jsx";
import { StyleFields, FinishFields } from "./GenerationStyleFields.jsx";
import { GenerationModelFields, SourceField } from "./ModelFields.jsx";
import OperationStatus from "./OperationStatus.jsx";
import { useProgressGate } from "./useProgressGate.js";
import {
  readGenerationDraft,
  saveGenerationDraft,
  clearGenerationDraft,
} from "../hooks/generationDraft.js";

import {
  generationDraftContent,
  hasGenerationDraft,
} from "../hooks/generationDraftContent.js";

export default function GenerationForm({
  projects,
  onCancel,
  onCreated,
  replacementJob,
  initialFile,
  mode = "model",
  onModeChange,
  onImportModel,
  overviewName,
  onOpenOverview,
}) {
  const { t, i18n } = useTranslation();
  const whiteModel = mode === "roam";
  const replacementId = replacementJob?.id;
  const completion = useProgressGate();
  const [finishes, setFinishes] = useState({ walls: "", floor: "" });
  const models = useModels({
    initialModel: replacementJob?.options?.model,
    initialEffort: replacementJob?.options?.reasoning_effort,
    preferredEffort: "medium",
    rememberEffort: false,
  });
  const picker = useRef(null);
  const preview = useRef(null);
  const sampleRequest = useRef(null);
  const [loadingSample, setLoadingSample] = useState(false);
  const backupPicker = useRef(null);
  const submitLock = useRef(false);
  const submitted = useRef(false);
  const draftTimer = useRef(null);
  const [preparing, setPreparing] = useState(false);
  const [file, setFile] = useState(null);
  const [image, setImage] = useState(null);
  const [imageInfo, setImageInfo] = useState(null);
  const [name, setName] = useState("");
  const [selectedStyle, setStyle] = useState("natural");
  const style = whiteModel ? "natural" : selectedStyle;
  const [styleDescription, setStyleDescription] = useState("");
  const [notes, setNotes] = useState("");
  const [manualReview, setManualReview] = useState(false);
  const reviewMode = manualReview ? "manual" : "preview";
  const libraryUnavailable =
    projects.health?.furniture_library?.available === false;
  const furnitureMode = whiteModel || libraryUnavailable ? "basic" : "library";
  const [busy, setBusy] = useState(false);
  const [importing, setImporting] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [error, setError] = useState("");
  const [clearing, setClearing] = useState(false);
  const clearingRef = useRef(false);
  const flushDraft = useRef(null);
  const draftReadable = useRef(false);
  const [draftLoaded, setDraftLoaded] = useState(false);
  const [draftError, setDraftError] = useState("");
  const applyDraft = (value = {}) => {
    const d = generationDraftContent(value);
    setFile(d.file);
    setName(d.name);
    setStyle(d.style);
    setStyleDescription(d.styleDescription);
    setNotes(d.notes);
    setFinishes(d.finishes);
    setManualReview(d.manualReview);
  };
  const currentDraft = {
    file,
    name,
    style: selectedStyle,
    styleDescription,
    notes,
    finishes,
    manualReview,
  };
  const hasDraft = hasGenerationDraft(currentDraft);
  const cancelSample = () => {
    sampleRequest.current?.abort();
    sampleRequest.current = null;
    setLoadingSample(false);
  };
  const clearDraft = async () => {
    if (busy || !draftLoaded || clearingRef.current) return;
    cancelSample();
    clearingRef.current = true;
    setClearing(true);
    flushDraft.current = null;
    clearTimeout(draftTimer.current);
    try {
      await clearGenerationDraft(mode, replacementId);
      applyDraft();
      setPreparing(false);
      setError("");
      setDraftError("");
      if (picker.current) picker.current.value = "";
    } catch {
      setDraftError("create.clearFailed");
    } finally {
      clearingRef.current = false;
      setClearing(false);
    }
  };
  useEffect(() => {
    let live = true;
    async function restoreDraft() {
      let saved;
      try {
        saved = await readGenerationDraft(mode, replacementId);
        draftReadable.current = true;
      } catch {
        if (live) setDraftError("create.storageUnavailable");
      }
      if (!live) return;
      if (saved?.version === 1 && hasGenerationDraft(saved)) {
        applyDraft(saved);
      } else if (replacementJob) {
        const o = replacementJob.options || {};
        applyDraft({
          name: replacementJob.name,
          style: o.style,
          styleDescription: o.style_description,
          notes: o.notes,
          finishes: { walls: o.wall_material, floor: o.floor_material },
          manualReview: o.review_mode === "manual",
        });
      } else if (initialFile) {
        choose(initialFile);
      }
      setDraftLoaded(true);
    }
    void restoreDraft();
    return () => {
      live = false;
    };
  }, []);
  useEffect(() => {
    if (!draftLoaded || clearing || !draftReadable.current) return;
    const persist = () => {
      clearTimeout(draftTimer.current);
      if (submitted.current || clearingRef.current) return;
      const value = generationDraftContent(currentDraft);
      return (
        hasGenerationDraft(value)
          ? saveGenerationDraft(value, mode, replacementId)
          : clearGenerationDraft(mode, replacementId)
      )
        .then(() => setDraftError(""))
        .catch(() => setDraftError("create.saveFailed"));
    };
    flushDraft.current = persist;
    const onHidden = () => {
      if (document.visibilityState === "hidden") persist();
    };
    draftTimer.current = setTimeout(persist, 300);
    document.addEventListener("visibilitychange", onHidden);
    return () => {
      clearTimeout(draftTimer.current);
      document.removeEventListener("visibilitychange", onHidden);
    };
  }, [
    draftLoaded,
    clearing,
    file,
    name,
    selectedStyle,
    styleDescription,
    notes,
    finishes,
    manualReview,
    mode,
    replacementId,
  ]);
  useEffect(
    () => () => {
      sampleRequest.current?.abort();
      flushDraft.current?.();
    },
    [],
  );
  useEffect(() => {
    setImageInfo(null);
    if (!file) {
      setImage(null);
      return;
    }
    const url = URL.createObjectURL(file);
    setImage({ file, url });
    return () => URL.revokeObjectURL(url);
  }, [file]);
  const choose = (value) => {
    if (!value) return;
    cancelSample();
    if (!["image/png", "image/jpeg", "image/webp"].includes(value.type)) {
      setError({ localKey: "create.invalidFile" });
      return;
    }
    if (value.size > 20 * 1024 * 1024) {
      setError({ localKey: "create.tooLarge" });
      return;
    }
    setFile(value);
    setName((current) => current || limitText(value.name.replace(/\.[^.]+$/, ""), 120));
    setError("");
  };
  const chooseSample = async () => {
    const request = new AbortController();
    sampleRequest.current = request;
    setLoadingSample(true);
    try {
      const response = await fetch("/sample-floorplan.png", {
        signal: request.signal,
      });
      if (!response.ok) throw new Error();
      const blob = await response.blob();
      if (!request.signal.aborted)
        choose(new File([blob], `${t("create.sampleName")}.png`, { type: "image/png" }));
    } catch {
      if (!request.signal.aborted) {
        cancelSample();
        setError({ localKey: "create.sampleFailed" });
      }
    }
  };
  const imageReady = imageInfo?.file === file && !!imageInfo.width;
  function submissionIssue() {
    if (loadingSample) return t("create.loadingSample");
    if (!file) return t("create.choose");
    if (imageInfo?.file !== file) return t("create.reading");
    if (!imageReady) return t("create.unreadable");
    if (models.loading) return t("create.loadingVision");
    if (!models.ready) return t("create.requireVision");
    if (style === "custom" && !styleDescription.trim())
      return t("create.describe");
    return "";
  }
  const blockedReason = submissionIssue();
  const cannotSubmit =
    busy || clearing || !draftLoaded || Boolean(blockedReason);
  const submit = async (event) => {
    event.preventDefault();
    if (cannotSubmit || submitLock.current) return;
    submitLock.current = true;
    completion.reset();
    setBusy(true);
    setError("");
    try {
      const form = new FormData();
      for (const [key, value] of Object.entries({
        file,
        name,
        creation_mode: mode,
        style,
        style_description: style === "custom" ? styleDescription.trim() : "",
        notes,
        collaboration: "true",
        review_mode: reviewMode,
        recognition_mode: "precise",
        model: models.model,
        reasoning_effort: models.effort,
        furniture_mode: furnitureMode,
        wall_material: whiteModel ? "" : finishes.walls,
        floor_material: whiteModel ? "" : finishes.floor,
      }))
        form.append(key, value);
      const job = await projects.create(form);
      // 离开表单后，新的页面可能已经保存了另一份同模式草稿。
      if (!(await completion.finish())) return;
      submitted.current = true;
      clearTimeout(draftTimer.current);
      void clearGenerationDraft(mode, replacementId).catch(() => {});
      onCreated(job);
    } catch (e) {
      setError(e);
    } finally {
      submitLock.current = false;
      setBusy(false);
    }
  };
  const nameField = (
    <div className="field">
      <label htmlFor="task-name">
        {whiteModel ? t("create.tourName") : t("create.taskName")}
        <small>{t("create.optional")}</small>
      </label>
      <input
        id="task-name"
        value={name}
        onChange={(e) => setName(limitText(e.target.value, 120))}
        placeholder={
          whiteModel ? t("create.tourExample") : t("create.taskExample")
        }
      />
    </div>
  );
  const notesField = (
    <div className="field">
      <label htmlFor="project-notes">
        {whiteModel ? t("create.planNotes") : t("create.brief")}{" "}
        <small>{t("create.optional")}</small>
      </label>
      <textarea
        id="project-notes"
        value={notes}
        onChange={(e) => setNotes(limitText(e.target.value, 3000))}
        placeholder={
          whiteModel ? t("create.notesExample") : t("create.briefExample")
        }
      />
    </div>
  );
  const sourceName =
    models.provider === "deepseek" ? "DeepSeek API" : t("create.local");
  const modelStatus = models.loading
    ? t("create.checkingVision")
    : !models.ready
      ? t("create.pickVision")
      : sourceName;
  return (
    <div className="new-task-page" data-mode={mode} data-has-file={!!file}>
      {draftError && <p role="alert">{t(draftError)}</p>}
      <header className="page-heading">
        <div>
          <h1>{t("shell.newProject")}</h1>
        </div>
        <div className="creation-import">
          <button
            type="button"
            className="secondary-button"
            title={
              overviewName
                ? t("create.viewProject", { name: overviewName })
                : t("create.viewSample")
            }
            disabled={busy || clearing || !draftLoaded || projects.loading}
            onClick={onOpenOverview}
          >
            <Box size={16} aria-hidden="true" />
            {overviewName ? t("create.topView") : t("create.sampleView")}
          </button>
          {hasDraft && (
            <button
              type="button"
              className="text-button clear-draft"
              disabled={busy || clearing || !draftLoaded}
              onClick={clearDraft}
            >
              <RotateCcw size={14} aria-hidden="true" />
              {clearing ? t("create.clearing") : t("create.clear")}
            </button>
          )}
          {!whiteModel && (
            <details
              className="creation-import-menu"
              onBlur={({ currentTarget, relatedTarget }) => {
                if (!currentTarget.contains(relatedTarget))
                  currentTarget.open = false;
              }}
              onKeyDown={(event) => {
                if (event.key === "Escape") {
                  event.currentTarget.open = false;
                  event.currentTarget.querySelector("summary").focus();
                }
              }}
            >
              <summary>
                <FolderOpen size={15} /> {t("create.import")}
              </summary>
              <div>
                <button
                  type="button"
                  className="secondary-button"
                  disabled={busy}
                  onClick={onImportModel}
                >
                  <Box size={16} /> {t("create.glb")}
                </button>
                <input
                  type="file"
                  accept=".zip"
                  hidden
                  ref={backupPicker}
                  onChange={async (e) => {
                    const f = e.target.files?.[0];
                    e.target.value = "";
                    if (!f) return;
                    if (submitLock.current) return;
                    submitLock.current = true;
                    completion.reset();
                    setImporting(true);
                    setBusy(true);
                    setError("");
                    try {
                      const form = new FormData();
                      form.append("file", f);
                      const job = await projects.importProject(form);
                      if (await completion.finish()) onCreated(job);
                    } catch (e) {
                      setError(e);
                    } finally {
                      submitLock.current = false;
                      setImporting(false);
                      setBusy(false);
                    }
                  }}
                />
                <button
                  type="button"
                  className="secondary-button"
                  disabled={busy}
                  onClick={() => backupPicker.current.click()}
                >
                  <FolderOpen size={16} /> {t("create.zip")}
                </button>
              </div>
            </details>
          )}
        </div>
      </header>
      <div
        className="creation-modes"
        role="group"
        aria-label={t("create.mode")}
      >
        {[
          ["model", Box, t("create.model"), t("create.modelHint")],
          ["roam", Compass, t("shell.roam"), t("create.tourHint")],
        ].map(([id, Icon, title, description]) => (
          <button
            key={id}
            type="button"
            aria-pressed={mode === id}
            disabled={busy || clearing || !draftLoaded}
            onClick={() => onModeChange(id, file)}
          >
            <Icon size={22} aria-hidden="true" />
            <span>
              <strong>{title}</strong>
              <small>{description}</small>
            </span>
            {mode === id && <Check size={15} className="mode-check" />}
          </button>
        ))}
      </div>
      {preparing && imageReady && (
        <ImagePreparation
          file={file}
          preview={preview}
          onClose={() => setPreparing(false)}
          onApply={(value) => {
            choose(value);
            setPreparing(false);
          }}
        />
      )}
      <form
        onSubmit={submit}
        onBlur={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget))
            flushDraft.current?.();
        }}
      >
        <fieldset
          disabled={busy || clearing || !draftLoaded}
          className="generation-fields"
        >
          <section className="upload-card">
            <div className="section-heading">
              <h2>{t("create.upload")}</h2>
              {imageReady && (
                <span className="creation-tag">
                  <Check size={14} /> {t("create.selected")}
                </span>
              )}
            </div>
            <button
              type="button"
              className={`upload-drop ${file ? "has-image" : ""} ${dragging ? "is-dragging" : ""}`}
              onClick={() => picker.current.click()}
              onDragOver={(e) => {
                e.preventDefault();
                if (!busy) setDragging(true);
              }}
              onDragLeave={() => setDragging(false)}
              onDrop={(e) => {
                e.preventDefault();
                setDragging(false);
                if (!busy && !clearing && draftLoaded)
                  choose(e.dataTransfer.files[0]);
              }}
            >
              {image?.file === file ? (
                <>
                  <img
                    ref={preview}
                    key={image.url}
                    src={image.url}
                    alt={t("create.preview")}
                    onLoad={({ currentTarget }) =>
                      setImageInfo({
                        file,
                        width: currentTarget.naturalWidth,
                        height: currentTarget.naturalHeight,
                      })
                    }
                    onError={() => setImageInfo({ file, width: 0 })}
                  />
                  <span className="replace-image">{t("create.replace")}</span>
                </>
              ) : (
                <>
                  <svg
                    className="upload-plan-art"
                    viewBox="0 0 220 130"
                    fill="none"
                    aria-hidden="true"
                  >
                    <rect
                      x="35"
                      y="8"
                      width="158"
                      height="112"
                      rx="7"
                      fill="#cfdfd4"
                      transform="rotate(6 114 64)"
                    />
                    <rect
                      x="27"
                      y="8"
                      width="158"
                      height="112"
                      rx="7"
                      fill="white"
                      stroke="#bed2c5"
                    />
                    <path d="M46 23h89m18 0h14v81H46V23" fill="#f0f6f2" />
                    <g
                      stroke="#315b4b"
                      strokeWidth="3.5"
                      strokeLinejoin="round"
                    >
                      <path d="M78 104H46V23H167V104H99M118 23V57M118 75V104M118 75H167M46 78H66M84 78H118" />
                      <path
                        d="M59 23H91M131 23H153M167 37V60"
                        stroke="#92c5c0"
                      />
                    </g>
                    <path
                      d="M99 104V84A20 20 0 0 0 79 104M118 57H101A17 17 0 0 0 118 74M66 78V95A17 17 0 0 0 83 78"
                      stroke="#7d9b8e"
                    />
                    <rect
                      x="58"
                      y="34"
                      width="40"
                      height="15"
                      rx="4"
                      fill="#75a38c"
                    />
                    <path d="M63 38v10M78 38v10M93 38v10" stroke="white" />
                    <rect
                      x="68"
                      y="55"
                      width="21"
                      height="11"
                      rx="5.5"
                      fill="#e8c58b"
                    />
                    <rect
                      x="128"
                      y="34"
                      width="29"
                      height="32"
                      rx="2"
                      fill="#ebce9f"
                    />
                    <path
                      d="M129 45h27M132 40h8M145 40h8"
                      stroke="white"
                      strokeWidth="3"
                    />
                    <path
                      d="M46 14h121M46 12v5M167 12v5M36 23v81M33 23h6M33 104h6"
                      stroke="#a2b8ab"
                    />
                  </svg>
                  <span className="upload-select">
                    <UploadCloud size={17} /> {t("create.drop")}
                  </span>
                  <small>{t("create.types")}</small>
                </>
              )}
            </button>
            {imageReady && (
              <p className="field-note" role="status">
                {t("create.pixels", {
                  width: imageInfo.width,
                  height: imageInfo.height,
                })}
              </p>
            )}
            <input
              ref={picker}
              type="file"
              accept="image/png,image/jpeg,image/webp"
              aria-label={t("create.picker")}
              hidden
              onChange={(e) => {
                choose(e.target.files[0]);
                e.target.value = "";
              }}
            />
            <div className="file-caption">
              <span>
                {file
                  ? `${file.name} · ${(file.size / 1024 / 1024).toFixed(2)} MB`
                  : t("create.dimensions")}
              </span>
              <button
                type="button"
                disabled={loadingSample}
                onClick={chooseSample}
              >
                {loadingSample ? t("create.loading") : t("create.useSample")}
              </button>
            </div>
            {replacementJob && !file && (
              <p className="field-note" role="status">
                {t("create.replaceHint")}
              </p>
            )}
            {file && (
              <div className="upload-actions">
                <button
                  type="button"
                  className="secondary-button"
                  disabled={!imageReady || loadingSample}
                  onClick={() => setPreparing(true)}
                >
                  {t("create.crop")}
                </button>
                <button
                  type="button"
                  className="text-button"
                  onClick={() => {
                    cancelSample();
                    setFile(null);
                    setError("");
                  }}
                >
                  <X size={14} /> {t("create.remove")}
                </button>
              </div>
            )}
            <FloorplanExamples />
            {!whiteModel && nameField}
          </section>
          <section className="generation-options">
            {!whiteModel && (
              <div className="section-heading">
                <h2>{t("create.preferences")}</h2>
              </div>
            )}
            <OperationStatus
              active={busy && !completion.completed}
              onIdle={completion.onIdle}
              failed={!!error}
              successLabel={t("create.submitted")}
              label={importing ? t("create.importing") : t("create.submitting")}
              detail={t("create.submitHint")}
            />
            {whiteModel && (
              <details className="roam-details">
                <summary>
                  {t("create.tourDetails")}
                  <small>
                    {name.trim() ||
                      (notes.trim()
                        ? t("create.hasNotes")
                        : t("create.optional"))}
                  </small>
                  <ChevronDown size={16} aria-hidden="true" />
                </summary>
                {nameField}
                {notesField}
              </details>
            )}
            {!whiteModel && (
              <StyleFields
                style={style}
                setStyle={setStyle}
                styleDescription={styleDescription}
                setStyleDescription={setStyleDescription}
              />
            )}
            {!whiteModel && notesField}
            <GenerationModelFields models={models} />

            {!whiteModel && (
              <FinishFields finishes={finishes} setFinishes={setFinishes} />
            )}
            <details
              className={
                whiteModel ? "model-advanced roam-details" : "model-advanced"
              }
            >
              <summary>
                {whiteModel ? t("create.recognition") : t("create.advanced")}
                <small role="status" data-ready={models.ready}>
                  {modelStatus}
                </small>
                <ChevronDown size={16} aria-hidden="true" />
              </summary>
              <SourceField models={models} />
            </details>
          </section>
        </fieldset>
        {error && (
          <div className="form-error" role="alert">
            {displayApiError(error, t)}
          </div>
        )}
        {!whiteModel && libraryUnavailable && (
          <p className="field-note" role="status">
            {t("create.basic")}
          </p>
        )}
        <div className="generation-footer">
          <div className="generation-review-choice">
            <div
              className="review-modes"
              role="radiogroup"
              aria-label={t("create.reviewMode")}
              aria-describedby="review-before-3d-help"
            >
              {[
                ["preview", Sparkles, t("create.automatic")],
                ["manual", ClipboardCheck, t("create.manual")],
              ].map(([value, Icon, label]) => (
                <label key={value}>
                  <input
                    type="radio"
                    name="review-mode"
                    value={value}
                    disabled={busy || clearing || !draftLoaded}
                    checked={reviewMode === value}
                    onChange={() => setManualReview(value === "manual")}
                  />
                  <span>
                    <Icon size={16} aria-hidden="true" />
                    {label}
                  </span>
                </label>
              ))}
            </div>
            <small id="review-before-3d-help" aria-live="polite">
              <span aria-hidden={manualReview}>
                {t("create.automaticHint")}
              </span>
              <span aria-hidden={!manualReview}>
                {t("create.editHint")}
                {i18n.language === "en" ? " " : ""}
                <span>{t("create.confirmOnce")}</span>
              </span>
            </small>
          </div>
          {(blockedReason || busy) && (
            <div className="creation-readiness" role="status">
              {busy
                ? importing
                  ? t("create.waitImport")
                  : t("create.waitCreate")
                : blockedReason}
            </div>
          )}
          <div className="generation-actions">
            <button
              type="button"
              className="secondary-button"
              disabled={busy}
              onClick={onCancel}
            >
              {t("create.back")}
            </button>
            <button
              className="primary-button"
              type="submit"
              disabled={cannotSubmit}
            >
              <InlineProgress
                active={busy && !completion.completed}
                failed={!!error}
                fallback={<ArrowRight size={15} />}
              />
              {busy
                ? importing
                  ? t("create.importing")
                  : t("create.creating")
                : manualReview
                  ? t("create.start")
                  : whiteModel
                    ? t("create.white")
                    : t("create.generate")}
            </button>
          </div>
        </div>
      </form>
    </div>
  );
}
