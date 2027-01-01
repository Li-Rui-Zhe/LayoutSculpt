import {languageQuery as reportQuery} from "../i18n/languages.js";
import { displayApiError, localError } from "../apiErrors.js";
import { useTranslation } from "react-i18next";
import { useEffect, useRef, useState } from "react";
import Modal from "./Modal.jsx";
import { guardedFetch } from "../connectionGuard.js";

export default function ShareExport({ job, viewer, rooms, roomId, onClose }) {
  const { t, i18n } = useTranslation();
  const [status, setStatus] = useState(""),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [url, setUrl] = useState(null);
  const cancelled = useRef(false),
    lock = useRef(false),
    request = useRef(null),
    ownedUrl = useRef(null);
  useEffect(() => {
    cancelled.current = false;
    return () => {
      cancelled.current = true;
      request.current?.abort();
      if (ownedUrl.current) URL.revokeObjectURL(ownedUrl.current);
    };
  }, []);
  const run = async () => {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError("");
    const engine = viewer.current?.captureSession(),
      original = engine?.cameraState();
    let changedView = false;
    const controller = new AbortController();
    request.current = controller;
    try {
      if (!engine || !original) throw localError("tours.waitForThe3DSceneTo");
      const response = await guardedFetch(
        `/api/jobs/${job.id}/report${reportQuery(i18n.language)}`,
        {
          signal: AbortSignal.any([
            controller.signal,
            AbortSignal.timeout(15000),
          ]),
        },
      );
      if (!response.ok) throw localError("tours.unableToReadTheDesignReport");
      const report = new DOMParser().parseFromString(
        await response.text(),
        "text/html",
      );
      if (cancelled.current) return;
      const gallery = report.createElement("section");
      gallery.className = "share-gallery";
      const append = (name, image) => {
        if (!image) throw localError("tours.theRenderIsStillLoadingTry");
        const figure = report.createElement("figure"),
          caption = report.createElement("figcaption"),
          img = report.createElement("img");
        caption.textContent = name;
        img.src = image;
        img.alt = name;
        figure.append(img, caption);
        gallery.append(figure);
      };
      setStatus({ localKey: "tours.preparingWholeHomeView" });
      changedView = true;
      engine.isolateRoom(null);
      engine.reset(false);
      append(t("tours.wholeHome"), engine.snapshot());
      for (let i = 0; i < rooms.length; i++) {
        if (cancelled.current) return;
        setStatus({
          localKey: "tours.preparingRoom",
          values: {
            current: i + 1,
            total: rooms.length,
            room: rooms[i].name,
          },
        });
        await new Promise((resolve) => requestAnimationFrame(resolve));
        if (cancelled.current) return;
        if (engine.focusRoom(rooms[i].id, false))
          append(rooms[i].name, engine.snapshot());
      }
      const note = report.createElement("p");
      note.textContent = t("tours.layoutsculptOpenThisBookletOfflineRenders");
      const style = report.createElement("style");
      style.textContent =
        ".share-gallery{display:grid;grid-template-columns:repeat(auto-fit,minmax(280px,1fr));gap:18px}.share-gallery figure{margin:0;break-inside:avoid}.share-gallery figure:first-child{grid-column:1/-1}.share-gallery img{width:100%;border-radius:16px}.share-gallery figcaption{padding:8px 0;font-weight:600}";
      report.head.append(style);
      report.body.querySelector("h1")?.after(note, gallery);
      const blob = new Blob(
        ["<!doctype html>" + report.documentElement.outerHTML],
        { type: "text/html;charset=utf-8" },
      );
      if (cancelled.current) return;
      if (ownedUrl.current) URL.revokeObjectURL(ownedUrl.current);
      ownedUrl.current = URL.createObjectURL(blob);
      setUrl(ownedUrl.current);
      setStatus({
        localKey: "tours.bookletReadyMb",
        values: {
          size: (blob.size / 1024 / 1024).toFixed(1),
        },
      });
    } catch (e) {
      if (!cancelled.current) setError(e);
    } finally {
      if (changedView && original && engine?.isCurrent()) {
        engine.isolateRoom(roomId || null);
        engine.restoreCamera(original);
      }
      lock.current = false;
      request.current = null;
      if (!cancelled.current) setBusy(false);
    }
  };
  return (
    <Modal
      title={t("tours.exportDesignBooklet")}
      className="workspace-help"
      onClose={onClose}
    >
      <p>{t("tours.includesTheWholeHomeRoomViews")}</p>
      <p>{t("tours.usesTheCurrentGeneratedVersionGenerate")}</p>
      <button className="primary-button" disabled={busy} onClick={run}>
        {busy
          ? t("tours.preparingDesign")
          : url
            ? t("tours.prepareAgain")
            : t("tours.createOfflineBooklet")}
      </button>
      {status && <p role="status">{displayApiError(status, t)}</p>}
      {error && <p role="alert">{displayApiError(error, t)}</p>}
      {url && (
        <a
          className="secondary-button"
          href={url}
          download={t("tours.designBookletHtml", {
            project: job.name.replace(/[\\/:*?"<>|]/g, "_"),
          })}
        >
          {t("tours.downloadBooklet")}
        </a>
      )}
    </Modal>
  );
}
