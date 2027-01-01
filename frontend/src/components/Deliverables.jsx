import {languageQuery as reportQuery} from "../i18n/languages.js";
import { readEditDraft } from "../editor/draftCache.js";
import { displayApiError, localError } from "../apiErrors.js";
import { useTranslation } from "react-i18next";
import { jobStageLabel } from "../jobStages.js";
import { useEffect, useRef, useState } from "react";
import {
  FolderDown,
  Check,
  Download,
  FileBox,
  Box,
  FileJson,
  ListChecks,
  Info,
  ArrowRight,
} from "lucide-react";
import { deliveryState, deliveryFingerprint } from "./deliveryState.js";
import { api, terminal } from "../api.js";
import OperationStatus from "./OperationStatus.jsx";
import { downloadFile } from "../downloadFile.js";

export default function Deliverables({
  job,
  projects,
  onEdit,
  onCapture,
  onShare,
}) {
  const { t, i18n } = useTranslation();
  const languageQuery = reportQuery(i18n.language);
  const [draftState, setDraftState] = useState({ loading: true });
  const [checkRevision, setCheckRevision] = useState(0);
  const [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const [pendingId, setPendingId] = useState(null);
  const lock = useRef(false),
    downloaded = useRef(null);
  const pendingDesign = useRef(null);
  const downloadRequest = useRef(null);
  const alive = useRef(true);
  const [downloading, setDownloading] = useState(false);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      downloadRequest.current?.abort();
    };
  }, []);
  async function readCurrent() {
    const [remote, layout] = await Promise.all([
      api(`/drafts/edit:${job.id}`),
      api(`/jobs/${job.id}/artifacts/layout.json`),
    ]);
    let local = null;
    try {
      local = readEditDraft(localStorage, `habitat-edit:${job.id}`);
    } catch (error) {
      if (error?.code === "draftIncompatible") throw error;
      if (error instanceof SyntaxError) return { unavailable: true };
    }
    return deliveryState(local, remote, layout);
  }
  useEffect(() => {
    let alive = true;
    if (job?.status !== "succeeded") return;
    setDraftState({ loading: true });
    readCurrent()
      .then((value) => {
        if (alive) setDraftState(value);
      })
      .catch((cause) => {
        if (alive) setDraftState({ unavailable: true, cause });
      });
    return () => {
      alive = false;
    };
  }, [job?.id, job?.status, checkRevision]);
  const pending = projects.jobs.find((item) => item.id === pendingId);
  const waiting = pendingId && !terminal(pending?.status);
  const download = async (id) => {
    if (!alive.current || downloadRequest.current) return;
    const controller = new AbortController();
    downloadRequest.current = controller;
    setDownloading(true);
    setError("");
    try {
      await downloadFile(
        `/api/jobs/${id}/bundle${languageQuery}`,
        `LayoutSculpt-${id.slice(0, 8)}.zip`,
        { signal: controller.signal },
      );
    } catch (e) {
      if (!controller.signal.aborted) setError(e);
    } finally {
      downloadRequest.current = null;
      if (!controller.signal.aborted) setDownloading(false);
    }
  };
  useEffect(() => {
    if (pending?.status === "succeeded" && downloaded.current !== pending.id) {
      downloaded.current = pending.id;
      void download(pending.id);
    }
  }, [pending?.id, pending?.status]);
  const exportCurrent = async () => {
    if (lock.current || waiting || downloading) return;
    lock.current = true;
    setBusy(true);
    setError("");
    try {
      const current = await readCurrent();
      if (!alive.current) return;
      setDraftState(current);
      if (current.unavailable) throw localError("draft.invalidDraftFormat");
      if (current.conflict) throw localError("delivery.conflictExport");
      const fingerprint = deliveryFingerprint(current.document);
      if (
        pending?.status === "succeeded" &&
        pendingDesign.current === fingerprint
      ) {
        await download(pending.id);
        return;
      }
      if (!current.changed) {
        await download(job.id);
        return;
      }
      const item = await projects.edit(
        job.id,
        { ...current.document, name: t("delivery.rebuild") },
        { selectResult: false },
      );
      pendingDesign.current = fingerprint;
      setPendingId(item.id);
    } catch (e) {
      setError(e);
    } finally {
      lock.current = false;
      setBusy(false);
    }
  };
  if (job?.status !== "succeeded" || !job?.result?.model_url)
    return (
      <div className="empty-state">
        <FolderDown size={38} />
        <h2>{t("delivery.pending")}</h2>
        <p>{t("delivery.pendingHint")}</p>
      </div>
    );
  const result = job.result;
  const updated = pending?.status === "succeeded";
  return (
    <section className="deliverables-page">
      <div className="delivery-hero">
        <span className="delivery-mark">
          <Check size={24} />
        </span>
        <div>
          <span className="eyebrow">{t("delivery.ready")}</span>
          <h2>{t("delivery.heading")}</h2>
          <p>
            {t("delivery.summary", {
              rooms: result.room_count,
              area: result.area,
            })}
          </p>
        </div>
      </div>
      <p className="workspace-note" role="status">
        {draftState.loading
          ? t("delivery.checking")
          : draftState.unavailable
            ? displayApiError(draftState.cause, t) || t("delivery.retryHint")
            : draftState.conflict
              ? t("delivery.conflict")
              : updated
                ? t("delivery.updated")
                : draftState.changed
                  ? t("delivery.changed")
                  : t("delivery.current")}
        {updated && (
          <button
            type="button"
            className="text-button"
            disabled={downloading}
            onClick={() => projects.select(pending)}
          >
            {t("delivery.open")}
          </button>
        )}
        <button className="text-button" onClick={onEdit}>
          {t("delivery.edit")}
        </button>
        {draftState.unavailable && (
          <button
            className="text-button"
            onClick={() => {
              setError("");
              setCheckRevision((n) => n + 1);
            }}
          >
            {t("delivery.recheck")}
          </button>
        )}
      </p>
      {error && (
        <p className="form-error" role="alert">
          {displayApiError(error, t)}
          <button className="text-button" onClick={() => setError("")}>
            {t("delivery.close")}
          </button>
        </p>
      )}
      <OperationStatus
        active={busy || downloading || !!waiting}
        failed={!!error || pending?.status === "failed"}
        cancelled={pending?.status === "cancelled"}
        successLabel={t("delivery.downloadStarted")}
        progress={waiting ? pending?.progress : undefined}
        label={
          downloading
            ? t("delivery.packing")
            : busy
              ? t("delivery.checkingDesign")
              : jobStageLabel(pending, t) || t("tasks.exporting")
        }
        detail={t("delivery.downloadHint")}
      />
      {["failed", "cancelled"].includes(pending?.status) && (
        <p className="form-error">
          {t("delivery.failed")}
          <button
            className="text-button"
            onClick={() => projects.select(pending)}
          >
            {t("roam.viewTask")}
          </button>
        </p>
      )}
      <div className="delivery-actions">
        <button
          className="secondary-button"
          disabled={
            busy ||
            waiting ||
            draftState.loading ||
            draftState.changed ||
            draftState.conflict ||
            draftState.unavailable
          }
          onClick={onShare}
        >
          {t("delivery.booklet")}
        </button>
        <a
          className="secondary-button"
          href={`/api/jobs/${job.id}/drawing/svg${languageQuery}`}
          download
        >
          {t("delivery.svg")}
        </a>
        <a
          className="secondary-button"
          href={`/api/jobs/${job.id}/drawing/dxf`}
          download
        >
          {t("delivery.dxf")}
        </a>
        <button
          className="primary-button"
          onClick={exportCurrent}
          disabled={
            busy ||
            downloading ||
            !!waiting ||
            draftState.loading ||
            draftState.conflict
          }
        >
          {busy || waiting || downloading
            ? t("delivery.preparing")
            : updated
              ? t("delivery.again")
              : draftState.changed
                ? t("delivery.rebuild")
                : t("delivery.download")}
        </button>
        <a
          className="secondary-button"
          href={`/api/jobs/${job.id}/report${languageQuery}`}
          target="_blank"
          rel="noreferrer"
        >
          {t("delivery.report")}
        </a>
      </div>
      <p className="field-note">{t("delivery.versionHint")}</p>
      <div className="deliverable-grid">
        {[
          [
            FileBox,
            t("delivery.model"),
            "GLB",
            draftState.document?.furniture.items.some(
              (item) => item.white_template,
            )
              ? t("delivery.preview")
              : t("delivery.modelHint"),
            result.model_url,
          ],
          ...(result.blend_url
            ? [
                [
                  Box,
                  t("delivery.blender"),
                  "BLEND",
                  t("delivery.blenderHint"),
                  result.blend_url,
                ],
              ]
            : []),
          [
            FileJson,
            t("delivery.data"),
            "JSON",
            t("delivery.dataHint"),
            result.layout_url,
          ],
          [
            ListChecks,
            t("delivery.manifest"),
            "JSON",
            t("delivery.manifestHint"),
            `/api/jobs/${job.id}/artifacts/manifest.json`,
          ],
          ...(result.quality_url
            ? [
                [
                  ListChecks,
                  t("delivery.checks"),
                  "JSON",
                  t("delivery.checksHint"),
                  result.quality_url,
                ],
              ]
            : []),
          ...(result.consistency_url
            ? [
                [
                  ListChecks,
                  t("delivery.consistency"),
                  "JSON",
                  t("delivery.consistencyHint"),
                  result.consistency_url,
                ],
              ]
            : []),
        ].map(([Icon, title, type, desc, url]) => (
          <a className="deliverable-card" key={url} href={url} download>
            <Icon size={25} strokeWidth={1.4} />
            <span className="file-type">{type}</span>
            <h3>{title}</h3>
            <p>{desc}</p>
            <span className="download-label">
              {t("delivery.file")} <Download size={14} />
            </span>
          </a>
        ))}
      </div>
      <div className="delivery-tip">
        <Info size={16} />
        <p>{t("delivery.materials")}</p>
        <button className="text-button" onClick={onCapture}>
          {updated ? t("delivery.capture") : t("delivery.previewDesign")}{" "}
          <ArrowRight size={14} />
        </button>
      </div>
    </section>
  );
}
