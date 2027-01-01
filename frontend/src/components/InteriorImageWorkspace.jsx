import { viewLabels } from "../sampleLabels.js";
import { limitText, textLength } from "../text.js";
import { displayApiError, localError } from "../apiErrors.js";
import { useTranslation } from "react-i18next";
import ImageCompare from "./ImageCompare.jsx";
import { useEffect, useRef, useState } from "react";
import {
  ArrowRight,
  Camera,
  Download,
  ImagePlus,
  Images,
  PlugZap,
  Plus,
  Sparkles,
  X,
  RefreshCw,
} from "lucide-react";
import { api } from "../api.js";
import { downloadFile } from "../downloadFile.js";
import InteriorImageGallery from "./InteriorImageGallery.jsx";
import WorkspaceSidebar from "./WorkspaceSidebar.jsx";
import { elapsedLabel, imageBrief, pollInteriorHistory } from "./interiorImageState.js";
import {
  exteriorDescriptionLimit,
  interiorExteriors,
} from "../hooks/interiorDraft.js";
import roomIllustration from "./interior-viewfinder.svg";
import "./interiorImageWorkspace.css";

const suggestions = [
  ["renders.afternoonLight", "renders.softAfternoonSunlightSlantsThroughThe"],
  ["renders.warmEvening", "renders.nightOutsideWarmLightFromThe"],
  ["renders.livedInLook", "renders.giveFabricsSubtleCreasesAndRetain"],
];

export default function InteriorImageWorkspace({
  active,
  reference,
  draft,
  offline,
  onChooseView,
  onConnections,
}) {
  const { t, i18n } = useTranslation();
  const view = viewLabels(reference, i18n.language);
  const [history, setHistory] = useState({
    items: [],
    panoramaBusy: false,
    loading: true,
    error: "",
  });
  const [capability, setCapability] = useState(null);
  const [panel, setPanel] = useState("compose");
  const [comparison, setComparison] = useState("result");
  const [revision, setRevision] = useState(0);
  const [sending, setSending] = useState(false);
  const [action, setAction] = useState("");
  const [failure, setFailure] = useState("");
  const [now, setNow] = useState(Date.now());
  const heading = useRef(null),
    request = useRef(null),
    alive = useRef(true);
  const current = history.items.find((item) => item.id === draft.submissionId);
  const running = history.items.find((item) => item.status === "generating");
  const busy = sending || history.loading || history.panoramaBusy || !!running;
  const ready = capability?.available && !offline;
  const imageUrl = current?.image_url;
  const { prompt, exterior, exteriorDescription } = draft;
  const hasBrief =
    exterior === "custom"
      ? !!exteriorDescription.trim()
      : exterior !== "auto" || !!prompt.trim();

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      request.current?.abort();
    };
  }, []);
  useEffect(() => {
    if (active) heading.current?.focus({ preventScroll: true });
  }, [active]);
  useEffect(() => {
    if (reference) {
      setPanel("compose");
      setFailure("");
    }
  }, [reference]);
  useEffect(() => {
    if (!active) return;
    const onFocus = () => setRevision((value) => value + 1);
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [active]);
  useEffect(() => {
    if (!active) return;
    setHistory((previous) => ({ ...previous, loading: true }));
    const controller = new AbortController();
    const stop = pollInteriorHistory({
      signal: controller.signal,
      onData: (value) =>
        setHistory({
          ...value,
          panoramaBusy: value.items.some(
            (item) =>
              item.context?.framing === "panorama" &&
              ["queued", "generating"].includes(item.status),
          ),
          items: value.items.filter(
            (item) => item.context?.framing !== "panorama",
          ),
          loading: false,
          error: "",
        }),
      onError: (error, retrying) =>
        setHistory((previous) => ({
          ...previous,
          loading: false,
          error: `${error.status === 404 ? t("renders.theServiceIsOutOfDate") : t("renders.unableToSyncHistoryExistingImages")}${retrying ? " " + t("renders.reconnecting") : " " + t("renders.selectSyncAgain")}`,
        })),
    });
    api("/interior-images/capability", { signal: controller.signal })
      .then((value) => {
        if (!controller.signal.aborted) setCapability(value);
      })
      .catch(() => {
        if (!controller.signal.aborted)
          setCapability({
            available: false,
            message: t("renders.cannotCheckImageGenerationSyncAgain"),
          });
      });
    return () => {
      stop();
      controller.abort();
    };
  }, [active, revision]);
  useEffect(() => {
    if (!active || !running) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [active, running?.id]);

  async function perform(id, work) {
    if (action || request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setAction(id);
    setFailure("");
    try {
      await work(controller.signal);
    } catch (error) {
      if (alive.current) setFailure(error);
    } finally {
      request.current = null;
      if (alive.current) {
        setAction("");
        setRevision((v) => v + 1);
      }
    }
  }
  async function generate(event) {
    event.preventDefault();
    if (!ready || !reference || busy || request.current || !hasBrief) return;
    const sourceRef = reference;
    const controller = new AbortController();
    request.current = controller;
    setSending(true);
    setFailure("");
    try {
      const source = await fetch(reference.image, {
        signal: controller.signal,
      });
      if (!source.ok) throw localError("renders.cannotReadTheSourceImageCapture");
      const form = new FormData();
      form.set("prompt", prompt.trim());
      form.set("view", await source.blob(), "view.jpg");
      form.set(
        "context",
        JSON.stringify({
          projectId: reference.projectId || "",
          title: reference.title || "",
          roomName: reference.roomName || "",
          roomKind: reference.roomKind,
          framing: reference.framing,
          lighting: reference.lighting,
          exterior,
          exteriorDescription:
            exterior === "custom" ? exteriorDescription.trim() : undefined,
        }),
      );
      const record = await api("/interior-image", {
        method: "POST",
        body: form,
        signal: controller.signal,
      });
      if (!alive.current) return;
      draft.submitted(sourceRef, record.id);
      setHistory((previous) => ({
        ...previous,
        items: [
          record,
          ...previous.items.filter((item) => item.id !== record.id),
        ],
      }));
      setComparison("result");
    } catch (error) {
      if (alive.current) setFailure(error);
    } finally {
      request.current = null;
      if (alive.current) {
        setSending(false);
        setRevision((v) => v + 1);
      }
    }
  }
  function reuse(item) {
    draft.choose(
      {
        image: item.view_url,
        projectId: item.context?.projectId || "",
        title: item.context?.title || t("renders.previousView"),
        roomName: item.context?.roomName || "",
        roomKind: item.context?.roomKind,
        framing: item.context?.framing,
        lighting: item.context?.lighting,
      },
      {
        prompt: imageBrief(item),
        exterior: item.context?.exterior || "auto",
        exteriorDescription: item.context?.exteriorDescription || "",
      },
    );
    setPanel("compose");
    setFailure("");
  }
  const cancel = (item) =>
    perform(item.id, (signal) =>
      api(`/interior-images/${item.id}/cancel`, { method: "POST", signal }),
    );
  const archive = (item) =>
    perform(item.id, (signal) =>
      api(`/interior-images/${item.id}/archive`, {
        method: "POST",
        signal,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ archived: !item.archived }),
      }),
    );
  const download = (item) =>
    perform(`download-${item.id}`, (signal) =>
      downloadFile(
        item.image_url,
        t("renders.layoutsculptRenderPng", { date: item.id.slice(0, 8) }),
        {
          signal,
        },
      ),
    );

  return (
    <section
      className="interior-image-page"
      aria-labelledby="effects-title"
      hidden={!active}
    >
      <header className="interior-image-heading">
        <div className="interior-image-title">
          <span className="interior-image-symbol">
            <ImagePlus size={23} />
          </span>
          <div>
            <h1 id="effects-title" ref={heading} tabIndex={-1}>
              {t("renders.renderStudio")}
            </h1>
          </div>
        </div>
        <nav
          className="interior-image-nav"
          aria-label={t("renders.renderWorkspaceView")}
        >
          <button
            aria-current={panel === "compose" ? "page" : undefined}
            onClick={() => setPanel("compose")}
          >
            <Sparkles size={16} />
            {t("renders.create")}
          </button>
          <button
            aria-current={panel === "gallery" ? "page" : undefined}
            onClick={() => {
              setPanel("gallery");
              setRevision((v) => v + 1);
            }}
          >
            <Images size={16} />
            {t("renders.myRenders")}{" "}
            <span>
              {
                history.items.filter((v) => v.status === "ready" && !v.archived)
                  .length
              }
            </span>
          </button>
        </nav>
      </header>
      {(history.error || failure) && (
        <div className="interior-notice" role="alert">
          <span>{displayApiError(failure || history.error, t)}</span>
          <button
            onClick={() => {
              setFailure("");
              setRevision((v) => v + 1);
            }}
          >
            <RefreshCw size={14} />
            {t("renders.syncAgain")}
          </button>
        </div>
      )}
      {running && (
        <div className="interior-job">
          <span className="interior-job-icon" aria-hidden="true">
            <ImagePlus size={17} />
          </span>
          <div className="interior-job-copy" role="status">
            <strong>{t("renders.generatingRender")}</strong>
            <small>{t("renders.keepBrowsingTheResultWillBe")}</small>
          </div>
          <div className="interior-job-actions">
            <span>{elapsedLabel(running.created_at, now)}</span>
            <button
              type="button"
              className="secondary-button"
              disabled={!!action}
              onClick={() => cancel(running)}
            >
              <X size={14} aria-hidden="true" />
              {action === running.id
                ? t("renders.canceling")
                : t("renders.cancelGeneration")}
            </button>
          </div>
          <div
            className="interior-job-track"
            role="progressbar"
            aria-label={t("renders.renderProgress")}
          >
            <i />
          </div>
        </div>
      )}
      <div className="interior-image-content">
        {panel === "gallery" ? (
          <InteriorImageGallery
            {...history}
            onRetry={() => setRevision((v) => v + 1)}
            onCompose={() => setPanel("compose")}
            onReuse={reuse}
            onArchive={archive}
            onDownload={download}
            onCancel={cancel}
            action={action}
            sending={sending}
          />
        ) : (
          <div className="interior-stage">
            {reference && (
              <div className="interior-stage-heading">
                <div>
                  <span className="interior-image-eyebrow">
                    {imageUrl
                      ? t("renders.roomRender")
                      : t("renders.currentView")}
                  </span>
                  <h2>
                    {view.title || t("renders.interiorView")}
                    {view.roomName ? ` · ${view.roomName}` : ""}
                  </h2>
                </div>
                <button
                  className="secondary-button"
                  disabled={sending}
                  onClick={onChooseView}
                >
                  <Camera size={14} /> {t("renders.retake")}
                </button>
              </div>
            )}
            {reference ? (
              <>
                {imageUrl && (
                  <div
                    className="interior-compare-tabs"
                    role="group"
                    aria-label={t("renders.comparisonMode")}
                  >
                    {[
                      ["result", t("renders.render")],
                      ["source", t("renders.value3DSourceView")],
                      ["compare", t("renders.sideBySide")],
                    ].map(([key, label]) => (
                      <button
                        key={key}
                        aria-pressed={comparison === key}
                        onClick={() => setComparison(key)}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                )}
                <div
                  className={`interior-image-comparison${imageUrl && comparison === "compare" ? " has-result" : ""}`}
                >
                  {(!imageUrl || comparison !== "result") && (
                    <figure>
                      <img
                        src={reference.image}
                        alt={t("renders.value3DScreenshotToBeSent")}
                      />
                      <figcaption>
                        {t("renders.value3DSourceView")}{" "}
                        <span>{t("renders.sourceSelected")}</span>
                      </figcaption>
                    </figure>
                  )}
                  {imageUrl && comparison !== "source" && (
                    <figure>
                      <img
                        src={imageUrl}
                        alt={t("renders.aiGeneratedInteriorRender")}
                      />
                      <figcaption>
                        {t("renders.roomRender")}{" "}
                        <span>{t("renders.savedLocally")}</span>
                      </figcaption>
                    </figure>
                  )}
                </div>
                <div className="interior-stage-actions">
                  <ImageCompare
                    title={t("renders.enlargeComparison")}
                    sources={[current?.view_url]}
                    sourceLabel={t("renders.original3DView")}
                    result={imageUrl}
                    resultLabel={t("renders.generatedRender")}
                  />
                  <p className="interior-stage-note">
                    {t("renders.compareLightingAndAtmosphereHereRefer")}
                  </p>
                  {imageUrl && (
                    <button
                      className="secondary-button"
                      disabled={!!action}
                      onClick={() => download(current)}
                    >
                      <Download size={15} />
                      {action
                        ? t("renders.preparing")
                        : t("renders.downloadFullResolution")}
                    </button>
                  )}
                </div>
              </>
            ) : (
              <div className="interior-image-empty">
                <img
                  className="interior-room-sketch"
                  src={roomIllustration}
                  width="320"
                  height="176"
                  alt=""
                />
                <h3>{t("renders.chooseAnInteriorView")}</h3>
                <p>{t("renders.adjustTheAngleInThe3")}</p>
                <button
                  className="primary-button"
                  disabled={!draft.loaded}
                  onClick={onChooseView}
                >
                  {t("renders.captureIn3D")} <ArrowRight size={16} />
                </button>
                {capability && !ready && (
                  <button
                    type="button"
                    className="text-button"
                    onClick={onConnections}
                  >
                    <PlugZap size={14} /> {t("renders.checkAiConnections")}
                  </button>
                )}
              </div>
            )}
            <p className="interior-draft-status" role="status">
              {draft.statusLabel ||
                (draft.loaded
                  ? t("renders.theSourceImageAndDescriptionAre")
                  : t("renders.restoringYourLastSession"))}
            </p>
          </div>
        )}
        {panel === "compose" && reference && (
          <WorkspaceSidebar
            label={t("renders.renderSidebar")}
            className="effects-sidebar"
          >
            <form
              className="interior-image-form"
              onSubmit={generate}
              aria-busy={sending}
            >
              <h2>{t("renders.renderSettings")}</h2>
              <div className="interior-exterior">
                <label htmlFor="interior-exterior-select">
                  {t("renders.windowViewLabel")}
                </label>
                <select
                  id="interior-exterior-select"
                  value={exterior}
                  disabled={sending}
                  onChange={(event) =>
                    draft.update({ exterior: event.target.value })
                  }
                >
                  {Object.entries(interiorExteriors).map(([value, label]) => (
                    <option key={value} value={value}>
                      {label}
                    </option>
                  ))}
                </select>
                {exterior === "custom" && (
                  <input
                    type="text"
                    aria-label={t("renders.customWindowView")}
                    value={exteriorDescription}
                    placeholder={t("renders.forExampleABayWithA")}
                    onChange={(event) =>
                      draft.update({ exteriorDescription: limitText(event.target.value, exteriorDescriptionLimit) })
                    }
                    disabled={sending}
                    required
                  />
                )}
              </div>
              <label htmlFor="interior-image-prompt">
                {t("renders.yourIdeas")}{" "}
                {exterior !== "auto" ? t("renders.optional") : ""}
              </label>
              <textarea
                id="interior-image-prompt"
                value={prompt}
                onChange={(event) =>
                  draft.update({ prompt: limitText(event.target.value, 1200) })
                }
                disabled={sending}
                placeholder={t("renders.keepTheLayoutWithSunshineOn")}
                rows={6}
                required={exterior === "auto"}
              />
              <small className="interior-image-length">
                {textLength(prompt)} / 1200
              </small>
              <div
                className="interior-prompt-options"
                aria-label={t("renders.ideas")}
              >
                {suggestions.map(([label, textKey]) => (
                  <button
                    key={label}
                    type="button"
                    disabled={sending}
                    onClick={() =>
                      draft.update({
                        prompt: prompt.trim()
                          ? limitText(`${prompt.trim()}\n${t(textKey)}`, 1200)
                          : t(textKey),
                      })
                    }
                  >
                    {t(label)} <Plus size={13} aria-hidden="true" />
                  </button>
                ))}
              </div>
              {current?.error && (
                <div className="interior-form-error" role="alert">
                  {displayApiError(current, t)}
                  <small>{t("renders.yourSourceAndDescriptionAreSaved")}</small>
                </div>
              )}
              {history.queue_pause && (
                <div className="interior-form-error" role="status">
                  {t("renders.panoramaQueuePaused")}
                  {displayApiError({ code: history.queue_pause_code, message: history.queue_pause }, t)}
                  <button
                    type="button"
                    className="text-button"
                    disabled={!!action || sending}
                    onClick={() =>
                      perform("resume", (signal) =>
                        api("/interior-images/queue/resume", {
                          method: "POST",
                          signal,
                        }),
                      )
                    }
                  >
                    {t("renders.resumeQueuedPanoramas")}
                  </button>
                </div>
              )}
              <button
                type="submit"
                className="primary-button interior-generate"
                disabled={!ready || busy || !!action || !hasBrief}
              >
                <Sparkles size={17} />
                {sending
                  ? t("renders.submitting")
                  : history.queue_pause
                    ? t("renders.waitingForThePanoramaQueue")
                    : history.panoramaBusy
                      ? t("renders.generatingPanoramaPleaseWait")
                      : history.loading
                        ? t("renders.syncingGenerationStatus")
                        : running
                          ? t("renders.generatingPleaseWait")
                          : current?.error
                            ? t("renders.regenerateWithThisDescription")
                            : imageUrl
                              ? t("renders.generateAnother")
                              : t("renders.generateRender")}
              </button>
              <div className="interior-connection">
                <span
                  className={`interior-connection-dot${ready ? " available" : ""}`}
                />
                <strong>
                  {offline
                    ? t("renders.workspaceDisconnected")
                    : capability?.available
                      ? t("renders.generateWithLocalCodex")
                      : capability
                        ? t("renders.imageGenerationConnectionRequired")
                        : t("renders.checkingImageGeneration")}
                </strong>
                <p>
                  {offline
                    ? t("renders.syncAgainOnceConnectedYourDraft")
                    : displayApiError({ code: capability?.message_code, message: capability?.message }, t)}
                </p>
                {!ready && (
                  <button
                    type="button"
                    className="text-button"
                    onClick={onConnections}
                  >
                    <PlugZap size={14} />
                    {t("renders.checkAiConnections")}
                  </button>
                )}
              </div>
              <details className="interior-privacy">
                <summary>{t("renders.generationAndPrivacy")}</summary>
                <p>{t("renders.whenYouConfirmOnlyThisImage")}</p>
              </details>
            </form>
          </WorkspaceSidebar>
        )}
      </div>
    </section>
  );
}
