import { limitText } from "../../text.js";
import { displayApiError, localError } from "../../apiErrors.js";
import { useTranslation } from "react-i18next";
import { i18n } from "../../i18n/index.js";
import ImageCompare from "../../components/ImageCompare.jsx";
import { useEffect, useRef, useState } from "react";
import {
  Scan,
  Camera,
  ImagePlus,
  FolderOpen,
  Download,
  History,
  Upload,
  CloudUpload,
  Box,
  Library,
  Pencil,
  Save,
} from "lucide-react";
import GaussianHistory from "./GaussianHistory.jsx";
import GaussianPreview from "./GaussianPreview.jsx";
import PhotoProgress from "./PhotoProgress.jsx";
import { exportAsset, maxFileBytes, readAsset } from "./asset.js";
import {
  reconstructCapture,
  reconstructPhoto,
  reviewEvidence,
} from "./capture.js";
import { getFile, listAssets, removeAsset, saveAsset } from "./storage.js";
import { api } from "../../api.js";
import "./gaussian.css";

const sample = {
  get name() {
    return i18n.t("gaussian.tealArmchairSample");
  },
  file: "teal-armchair.splat",
  source: "singlePhotoSample",
};
const origins = [
  "singlePhotoSample",
  "orbitSample",
  "fileImport",
  "singlePhotoTriposr",
  "colmapOrbitReconstruction",
  "orbitSilhouetteReconstruction",
];
function sourceLabel(source, t) {
  const refined = source?.startsWith("refined:");
  const code = refined ? source.slice("refined:".length) : source;
  if (!origins.includes(code)) return source;
  const label = t("gaussian." + code);
  return refined ? t("gaussian.aiRefinement") + " " + label : label;
}
const loadingSample = "gaussian.loadingSample";
const defaults = { height: 0.8, turn: 0, tilt: 0 };

function centimeters(meters) {
  return String(Number((meters * 100).toFixed(10)));
}

function validCentimeters(value) {
  return Number(value) >= 1 && Number(value) <= 2000;
}

export default function GaussianStudio({ onLibrary }) {
  const { t } = useTranslation();
  const [asset, setAsset] = useState(null),
    [settings, setSettings] = useState(defaults);
  const [heightCm, setHeightCm] = useState(centimeters(defaults.height)),
    [enteredName, setName] = useState(""),
    [savedItem, setSavedItem] = useState(null);
  const [dragging, setDragging] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [mode, setMode] = useState("single"),
    [source, setSource] = useState("");
  const [busy, setBusy] = useState("gaussian.loadingHistory"),
    [error, setError] = useState(""),
    [notice, setNotice] = useState("");
  const busyLabel =
    busy && (typeof busy === "string" ? t(busy) : t(busy.key, busy.values));
  const canCancelOrbit =
    typeof busy === "object" ||
    busy === "gaussian.readingOrbitImages" ||
    busy === "gaussian.aiIsAnalyzingReconstructionMetrics";
  const [clockwise, setClockwise] = useState(null),
    [elevation, setElevation] = useState(null);
  const [capture, setCapture] = useState(null);
  const [photoProgressId, setPhotoProgressId] = useState(null);
  const single = capture?.kind === "single";
  const [feedback, setFeedback] = useState("");
  const [otherVersion, setOtherVersion] = useState(null);
  const [showingNew, setShowingNew] = useState(false);
  const snapshotRef = useRef(null);
  const sampleAsset = useRef(null);
  const workbench = useRef(null);
  const upload = useRef(null),
    photo = useRef(null),
    photos = useRef(null),
    active = useRef(null);
  const validHeight = validCentimeters(heightCm);
  const name = enteredName ?? sample.name;
  const canSave = asset && name.trim() && validHeight && !busy;
  function install(
    next,
    label,
    origin,
    item = null,
    pose = null,
    inputs = null,
  ) {
    setCapture(inputs);
    setOtherVersion(null);
    setShowingNew(false);
    setFeedback("");
    const size = Number(
      Math.max(0.01, Math.min(20, next.max[1] - next.min[1])).toFixed(3),
    );
    const transform = pose || { ...defaults, height: size };
    setAsset(next);
    setName(label == null ? null : limitText(label, 80));
    setSource(origin);
    setSavedItem(item);
    setSettings(transform);
    setHeightCm(centimeters(transform.height));
  }
  async function run(label, operation) {
    active.current?.abort();
    const controller = new AbortController();
    active.current = controller;
    setBusy(label);
    setError("");
    setNotice("");
    try {
      await operation(controller.signal);
    } catch (e) {
      if (!controller.signal.aborted)
        setError(e.message ? e : { localKey: "gaussian.operationFailedTryAgain" });
    } finally {
      if (active.current === controller) {
        active.current = null;
        setBusy("");
        setPhotoProgressId(null);
      }
    }
  }
  async function loadSample(signal) {
    if (!sampleAsset.current) {
      const response = await fetch(`/gaussian/${sample.file}`, { signal });
      if (!response.ok)
        throw localError("gaussian.couldNotLoadTryAgain", { name: sample.name });
      const buffer = await response.arrayBuffer();
      signal.throwIfAborted();
      sampleAsset.current = readAsset(buffer, sample.file);
    }
    install(sampleAsset.current, null, sample.source);
  }
  useEffect(() => {
    run("gaussian.loadingHistory", async (signal) => {
      try {
        const all = await listAssets();
        signal.throwIfAborted();
        if (all.length) return await restore(all[0], signal);
      } catch {
        signal.throwIfAborted();
        setError({ localKey: "gaussian.cannotRestoreYourLastDesignOpen" });
      }
      setBusy(loadingSample);
      await loadSample(signal);
    });
    return () => {
      active.current?.abort();
      active.current = null;
    };
  }, []);
  async function installGenerated(result, label, origin, signal) {
    signal.throwIfAborted();
    const next = readAsset(result.buffer, "generated.splat");
    install(next, label, origin, null, defaults, result.capture);
    await remember(signal, {
      asset: next,
      name: label,
      source: origin,
      settings: defaults,
      capture: result.capture,
    });
  }
  function loadFile(file) {
    if (!file) return;
    return run("gaussian.readingGaussianFile", async (signal) => {
      if (file.size > maxFileBytes)
        throw localError("gaussian.gaussianFilesMustBe96Mb");
      const next = readAsset(await file.arrayBuffer(), file.name);
      signal.throwIfAborted();
      install(next, file.name.replace(/\.[^.]+$/, ""), "fileImport");
    });
  }
  function dropPhoto(event) {
    event.preventDefault();
    setDragging(false);
    if (busy && busy !== loadingSample) return;
    const files = event.dataTransfer.files;
    if (files.length !== 1 || !/^image\/(jpeg|png|webp)$/.test(files[0].type)) {
      setError({ localKey: "gaussian.dropOneJpgPngOrWebp" });
      return;
    }
    fromPhoto(files[0]);
  }
  function fromPhoto(file) {
    if (!file) return;
    setMode("single");
    return run("gaussian.generating3DModel", async (signal) => {
      const progressId = crypto.randomUUID();
      setPhotoProgressId(progressId);
      const result = await reconstructPhoto(file, signal, progressId);
      await installGenerated(
        result,
        limitText(file.name.replace(/\.[^.]+$/, "").trim(), 80) || t("gaussian.singlePhotoFurniture"),
        "singlePhotoTriposr",
        signal,
      );
      setNotice({ localKey: "gaussian.savedToHistoryAutomatically" });
    });
  }
  function fromCapture(files) {
    if (!files.length) return;
    if (files.length === 1 && files[0].type.startsWith("image/"))
      return fromPhoto(files[0]);
    return run("gaussian.readingOrbitImages", async (signal) => {
      const result = await reconstructCapture(
        files,
        { clockwise, elevation },
        signal,
        (status) => {
          if (!signal.aborted) setBusy(status);
        },
      );
      await installGenerated(
        result,
        t("gaussian.orbitFurniture"),
        result.source,
        signal,
      );
      setNotice({
        localKey: "gaussian.generatedFromViewsAndSavedAutomatically",
        values: {
          views: result.views,
        },
      });
    });
  }
  function snapshot() {
    return { asset, source, savedItem, capture, name, settings, heightCm };
  }
  function switchVersion() {
    if (!otherVersion || busy) return;
    setOtherVersion(snapshot());
    setAsset(otherVersion.asset);
    setName(otherVersion.name);
    setSource(otherVersion.source);
    setCapture(otherVersion.capture);
    setSavedItem(otherVersion.savedItem);
    setSettings(otherVersion.settings);
    setHeightCm(otherVersion.heightCm);
    setShowingNew(!showingNew);
    setNotice("");
    setError("");
  }
  function refine() {
    if (!capture || busy || !validHeight) return;
    return run(
      "gaussian.aiIsAnalyzingReconstructionMetrics",
      async (signal) => {
        const plan = await api("/diy/gaussian/refinement", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(reviewEvidence(asset, capture, feedback.trim())),
          signal,
          timeoutMs: 120000,
        });
        signal.throwIfAborted();
        const result = await reconstructCapture(
          null,
          capture.options,
          signal,
          (status) => {
            if (!signal.aborted) setBusy(status);
          },
          capture,
          plan.strategy,
        );
        signal.throwIfAborted();
        const next = readAsset(result.buffer, "refined.splat");
        const suffix = source.startsWith("refined:") ? "" : " " + t("gaussian.refined");
        const nextName =
          limitText(name.trim() || t("gaussian.orbitFurniture"), 80 - suffix.length) + suffix;
        const origin = "refined:" + result.source;
        if (!showingNew) setOtherVersion(snapshot());
        setAsset(next);
        setName(nextName);
        setSource(origin);
        setCapture(result.capture);
        setSavedItem(null);
        setShowingNew(true);
        await remember(signal, {
          asset: next,
          name: nextName,
          source: origin,
          settings,
          capture: result.capture,
        });
        setNotice(plan.model + " · " + plan.reason);
      },
    );
  }
  const changeFile = (event, read) => {
    const files = Array.from(event.target.files);
    event.target.value = "";
    read(files);
  };
  async function remember(signal, result) {
    setPhotoProgressId(null);
    setBusy("gaussian.savingToHistory");
    try {
      await persist(signal, result);
    } catch {
      signal.throwIfAborted();
      throw localError("gaussian.modelGeneratedButAutosaveFailedCheck");
    }
  }
  async function persist(signal, result = snapshot()) {
    const item = await saveAsset(
      {
        id: result.savedItem?.id || crypto.randomUUID(),
        name: result.name.trim(),
        settings: result.settings,
        source: result.source,
        count: result.asset.count,
        updated: Date.now(),
      },
      result.asset.buffer,
      result.capture,
    );
    signal.throwIfAborted();
    setSavedItem(item);
    setName(item.name);
    return item;
  }
  function save() {
    if (!canSave) return;
    return run("gaussian.savingDesign", async (signal) => {
      await persist(signal);
      setNotice({ localKey: "gaussian.savedToThisBrowserSHistory" });
    });
  }
  async function restore(item, signal) {
    const record = await getFile(item.id);
    if (!record) throw localError("gaussian.designFileRemoved");
    const value = readAsset(record.buffer ?? record, "saved.splat");
    signal.throwIfAborted();
    install(
      value,
      item.name,
      item.source,
      item,
      item.settings,
      record.capture || null,
    );
    if (record.capture)
      setMode(record.capture.kind === "single" ? "single" : "capture");
    else if (item.source === sample.source) setMode("single");
    else if (item.source === "orbitSample") setMode("capture");
  }
  function open(item) {
    if (
      item.id &&
      item.id === savedItem?.id &&
      item.updated === savedItem.updated
    ) {
      setHistoryOpen(false);
      return;
    }
    return run("gaussian.openingDesign", async (signal) => {
      if (item.id) await restore(item, signal);
      else {
        await loadSample(signal);
        setMode("single");
      }
      setHistoryOpen(false);
      workbench.current?.scrollIntoView({ block: "nearest" });
    });
  }
  function discard(item) {
    return run("gaussian.deletingDesign", async (signal) => {
      await removeAsset(item.id);
      signal.throwIfAborted();
      if (savedItem?.id === item.id) setSavedItem(null);
      if (otherVersion?.savedItem?.id === item.id)
        setOtherVersion({ ...otherVersion, savedItem: null });
      setNotice({ localKey: "gaussian.removedFromHistory" });
    });
  }
  function download() {
    if (!canSave) return;
    try {
      const buffer = exportAsset(asset, settings),
        url = URL.createObjectURL(
          new Blob([buffer], { type: "application/octet-stream" }),
        );
      const link = document.createElement("a");
      link.href = url;
      link.download =
        (name.trim().replace(/[\\/:*?"<>|]/g, "_") || t("versions.furniture")) +
        ".splat";
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 30000);
      setNotice({ localKey: "gaussian.splatExportedWithTheCurrentDimensions" });
    } catch {
      setError({ localKey: "gaussian.exportFailedRetry" });
    }
  }
  function placeInLibrary() {
    if (!canSave) return;
    return run("gaussian.creatingAPlaceableFurnitureMesh", async (signal) => {
      const { placementMesh } = await import("./placementMesh.js");
      signal.throwIfAborted();
      const mesh = await placementMesh(asset, settings, capture?.faces);
      signal.throwIfAborted();
      const item = await persist(signal);
      const form = new FormData();
      form.append(
        "file",
        new Blob([mesh], { type: "model/gltf-binary" }),
        item.name + ".glb",
      );
      const saved = await api("/library/import", {
        method: "POST",
        body: form,
        signal,
      });
      signal.throwIfAborted();
      onLibrary(saved.name);
    });
  }
  return (
    <section
      className="gs-studio"
      aria-label={t("gaussian.gaussianSplattingDiyPage")}
    >
      <header className="gs-heading">
        <h1>{t("gaussian.gaussianSplattingDiy")}</h1>
        <div className="gs-actions">
          <button
            type="button"
            aria-haspopup="dialog"
            onClick={() => setHistoryOpen(true)}
          >
            <History size={16} />
            {t("gaussian.history")}
          </button>
          <button
            type="button"
            disabled={!!busy}
            onClick={() => upload.current.click()}
            title={t("gaussian.splatAnd3DgsPlyUp")}
          >
            <FolderOpen size={16} />
            {t("gaussian.importModel")}
          </button>
        </div>
        <input
          type="file"
          aria-label={t("gaussian.importGaussianFile")}
          accept=".splat,.ply"
          ref={upload}
          hidden
          onChange={(e) => changeFile(e, (files) => loadFile(files[0]))}
        />
      </header>
      <div className="gs-layout">
        <div className="gs-workbench" ref={workbench}>
          {asset ? (
            <GaussianPreview
              asset={asset}
              settings={settings}
              snapshotRef={snapshotRef}
              frontView={single || source === sample.source}
            />
          ) : (
            <div className="gs-stage gs-empty">
              <Scan size={36} />
              <span>{busyLabel || t("gaussian.selectAnAssetToPreview")}</span>
            </div>
          )}
          <div className="gs-caption">
            <Box size={20} aria-hidden="true" />
            <div>
              <strong title={name}>
                {name || t("gaussian.furniturePreview")}
              </strong>
              <small>
                {asset
                  ? t("gaussian.splatsLabel", {
                      source: sourceLabel(source, t),
                      splats: asset.count.toLocaleString(i18n.language),
                    })
                  : ""}
              </small>
            </div>
            <ImageCompare
              title={
                single
                  ? t("gaussian.comparePhotoAndModel")
                  : t("gaussian.compareOrbitPhotosAndReconstruction")
              }
              sources={capture?.photos}
              sourceLabel={
                single
                  ? t("gaussian.originalPhoto")
                  : t("gaussian.orbitReference")
              }
              result={() => snapshotRef.current?.()}
              resultLabel={t("gaussian.currentReconstructionView")}
            />
          </div>
        </div>
        <div className="gs-panel">
          <div className="gs-source">
            <div
              className="gs-inputs"
              role="group"
              aria-label={t("gaussian.gaussianSource")}
            >
              <button
                type="button"
                aria-pressed={mode === "single"}
                onClick={() => setMode("single")}
              >
                <ImagePlus size={16} />
                {t("gaussian.singlePhoto")}
              </button>
              <button
                type="button"
                aria-pressed={mode === "capture"}
                onClick={() => setMode("capture")}
              >
                <Camera size={16} />
                {t("gaussian.orbitCapture")}
              </button>
            </div>
            {mode === "single" ? (
              <>
                {!photoProgressId && (
                  <>
                    <button
                      className="gs-upload"
                      type="button"
                      aria-label={t("gaussian.uploadOnePhotoToGenerate")}
                      disabled={!!busy && busy !== loadingSample}
                      data-dragging={dragging}
                      onClick={() => photo.current.click()}
                      onDragOver={(event) => {
                        event.preventDefault();
                        if (!event.currentTarget.disabled) setDragging(true);
                      }}
                      onDragLeave={() => setDragging(false)}
                      onDrop={dropPhoto}
                    >
                      <CloudUpload size={26} />
                      <strong>
                        {dragging
                          ? t("gaussian.releaseToGenerate")
                          : t("gaussian.uploadOnePhotoToGenerate")}
                      </strong>
                      <span>{t("gaussian.jpgPngWebpUpTo20")}</span>
                    </button>
                    <p>{t("gaussian.takeAThreeQuarterFrontPhoto")}</p>
                  </>
                )}
                <input
                  type="file"
                  aria-label={t("gaussian.singleFurniturePhoto")}
                  accept="image/jpeg,image/png,image/webp"
                  ref={photo}
                  hidden
                  onChange={(e) =>
                    changeFile(e, (files) => fromPhoto(files[0]))
                  }
                />
              </>
            ) : (
              <>
                <p>{t("gaussian.circleTheItemAtASteady")}</p>
                <div className="gs-capture-fields">
                  <label>
                    {t("gaussian.orbitDirection")}
                    <select
                      aria-label={t("gaussian.cameraDirectionFromAbove")}
                      value={
                        clockwise == null ? "auto" : clockwise ? "cw" : "ccw"
                      }
                      onChange={(e) =>
                        setClockwise(
                          e.target.value === "auto"
                            ? null
                            : e.target.value === "cw",
                        )
                      }
                    >
                      <option value="auto">{t("gaussian.autoDetect")}</option>
                      <option value="cw">{t("gaussian.clockwise")}</option>
                      <option value="ccw">
                        {t("gaussian.counterclockwise")}
                      </option>
                    </select>
                  </label>
                  <label>
                    {t("gaussian.downwardAngle")}
                    <select
                      value={elevation ?? "auto"}
                      onChange={(e) =>
                        setElevation(
                          e.target.value === "auto"
                            ? null
                            : Number(e.target.value),
                        )
                      }
                    >
                      <option value="auto">{t("gaussian.autoEstimate")}</option>
                      {[0, 10, 20, 30].map((v) => (
                        <option key={v} value={v}>
                          {v}°{v === 0 ? t("gaussian.eyeLevel") : ""}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>
                <button
                  className="primary-button"
                  type="button"
                  disabled={!!busy}
                  onClick={() => photos.current.click()}
                >
                  <Upload size={17} />
                  {t("gaussian.choosePhotosOrVideo")}
                </button>
                <input
                  ref={photos}
                  hidden
                  type="file"
                  multiple
                  accept="image/jpeg,image/png,image/webp,video/mp4,video/webm,video/quicktime"
                  aria-label={t("gaussian.orbitPhotosOrVideo")}
                  onChange={(e) => changeFile(e, fromCapture)}
                />
              </>
            )}
            {photoProgressId ? (
              <PhotoProgress
                key={photoProgressId}
                id={photoProgressId}
                onCancel={() => active.current?.abort()}
              />
            ) : (
              busy && (
                <div className="gs-feedback" role="status">
                  {busyLabel}{" "}
                  {canCancelOrbit && (
                    <button
                      type="button"
                      onClick={() => active.current?.abort()}
                    >
                      {t("gaussian.cancel")}
                    </button>
                  )}
                </div>
              )
            )}
            {error && (
              <p role="alert" className="gs-error">
                {displayApiError(error, t)}
              </p>
            )}
          </div>
          {capture && !single && (
            <section
              className="gs-refine"
              aria-label={t("gaussian.refineReconstruction")}
            >
              <input
                aria-label={t("gaussian.refinementRequestOptional")}
                placeholder={t("gaussian.whatShouldImproveOptional")}
                value={feedback}
                disabled={!!busy}
                onChange={(e) => setFeedback(limitText(e.target.value, 400))}
              />
              <button
                type="button"
                disabled={!!busy || !validHeight}
                onClick={refine}
              >
                {t("gaussian.refineWithAi")}
              </button>
              {otherVersion && (
                <button type="button" disabled={!!busy} onClick={switchVersion}>
                  {showingNew
                    ? t("gaussian.compareOriginal")
                    : t("gaussian.viewRefinement")}
                </button>
              )}
              <p>{t("gaussian.aiSelectsAStrategyFromMetrics")}</p>
            </section>
          )}
          <div className="gs-save">
            <label>
              {t("gaussian.designName")}
              <input
                value={name}
                disabled={!asset || !!busy}
                onChange={(e) => setName(limitText(e.target.value, 80))}
              />
            </label>
            <div className="gs-size">
              <label>
                {t("gaussian.placementHeight")}
                <span>
                  <input
                    type="number"
                    inputMode="decimal"
                    aria-label={t("gaussian.placementHeightCm")}
                    aria-invalid={!validHeight}
                    min="1"
                    max="2000"
                    step="any"
                    value={heightCm}
                    disabled={!asset || !!busy}
                    onFocus={(e) => e.target.select()}
                    onChange={(e) => {
                      const value = e.target.value;
                      setHeightCm(value);
                      if (validCentimeters(value))
                        setSettings((s) => ({
                          ...s,
                          height: Number(value) / 100,
                        }));
                    }}
                  />
                  {t("gaussian.cm")}
                  <Pencil size={13} aria-hidden="true" />
                </span>
              </label>
              {!validHeight && (
                <small className="gs-error" role="alert">
                  {t("gaussian.enter1To2000Cm")}
                </small>
              )}
              {validHeight &&
                (Number(heightCm) < 2 || Number(heightCm) > 300) && (
                  <p className="gs-notice" role="status">
                    {t("gaussian.placementClampsHeightTo2300")}
                  </p>
                )}
            </div>
            <div className="gs-outputs">
              <button type="button" disabled={!canSave} onClick={save}>
                <Save size={15} />
                {savedItem ? t("diy.saveChanges") : t("gaussian.saveDesign")}
              </button>
              <button type="button" disabled={!canSave} onClick={download}>
                <Download size={15} />
                {t("gaussian.exportSplat")}
              </button>
            </div>
            <button
              className="gs-library primary-button"
              type="button"
              disabled={!canSave}
              onClick={placeInLibrary}
            >
              <Library size={16} />
              {t("gaussian.saveToFurnitureLibrary")}
            </button>
            {notice && (
              <p className="gs-notice" role="status">
                {displayApiError(notice, t)}
              </p>
            )}
          </div>
        </div>
      </div>
      {historyOpen && (
        <GaussianHistory
          sample={sample}
          currentId={savedItem?.id}
          busy={busyLabel}
          error={displayApiError(error, t)}
          onOpen={open}
          onRemove={discard}
          onClose={() => setHistoryOpen(false)}
        />
      )}
    </section>
  );
}
