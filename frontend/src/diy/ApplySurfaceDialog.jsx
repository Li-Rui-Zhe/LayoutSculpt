import { readEditDraft } from "../editor/draftCache.js";
import { displayApiError } from "../apiErrors.js";
import { useTranslation } from "react-i18next";
import { useEffect, useState } from "react";
import Modal from "../components/Modal.jsx";
import ProjectTargetSelect from "../library/ProjectTargetSelect.jsx";
import { api } from "../api.js";
import { toDraft, restorableDraft } from "../editor/geometry.js";
import { wallSides } from "../editor/designTools.js";

export default function ApplySurfaceDialog({
  material,
  category,
  jobs,
  currentId,
  currentDraft,
  onApply,
  onClose,
}) {
  const { t } = useTranslation();
  const [jobId, setJobId] = useState(currentId || "");
  const [loaded, setLoaded] = useState(null),
    [error, setError] = useState("");
  const [targetId, setTargetId] = useState(""),
    [side, setSide] = useState("left");
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    setLoaded(null);
    setTargetId("");
    setError("");
    if (!jobId) return;
    if (
      currentDraft?.jobId === jobId &&
      restorableDraft(currentDraft.document)
    ) {
      setLoaded({ jobId, document: currentDraft.document });
      return;
    }
    try {
      const local = readEditDraft(localStorage, `habitat-edit:${jobId}`);
      if (restorableDraft(local?.document)) {
        setLoaded({ jobId, document: local.document });
        return;
      }
    } catch (cause) {
      if (cause?.code === "draftIncompatible") {
        setError(cause);
        return;
      }
      /* 缓存不可用时读取服务端。 */
    }
    const controller = new AbortController();
    const read = async () => {
      try {
        const draft = await api(`/drafts/edit:${jobId}`, {
          signal: controller.signal,
        });
        const document = restorableDraft(draft.document)
          ? draft.document
          : toDraft(
              await api(`/jobs/${jobId}/artifacts/layout.json`, {
                signal: controller.signal,
              }),
            );
        if (!controller.signal.aborted) setLoaded({ jobId, document });
      } catch (e) {
        if (!controller.signal.aborted) setError(e);
      }
    };
    void read();
    return () => controller.abort();
  }, [jobId, retry, currentDraft]);
  const doc = loaded?.jobId === jobId ? loaded.document : null;
  const type = category === "floor" ? "rooms" : "walls";
  const targets = doc?.layout[type].filter((item) => !item.edit_hidden) || [];
  const target = targets.find((item) => item.id === targetId);
  return (
    <Modal
      title={t("diy.apply", {
        surface: category === "floor" ? t("diy.floor") : t("diy.wall"),
        name: material.name,
      })}
      onClose={onClose}
      className="surface-apply-dialog"
    >
      <p>{t("diy.materialSavedSelectALocationTo")}</p>
      <ProjectTargetSelect
        jobs={jobs}
        value={jobId}
        currentId={currentId}
        caption={t("diy.targetLayout")}
        label={t("diy.materialTargetLayout")}
        onChange={setJobId}
      />
      {jobId && !doc && !error && (
        <p role="status">{t("diy.loadingAvailableLocations")}</p>
      )}
      {error && (
        <p role="alert">
          {displayApiError(error, t)}{" "}
          <button onClick={() => setRetry((v) => v + 1)}>
            {t("diy.retry")}
          </button>
        </p>
      )}
      {doc && (
        <label>
          {type === "rooms" ? t("diy.roomFloor") : t("diy.targetWall")}
          <select
            aria-label={t("diy.materialPlacement")}
            value={targetId}
            onChange={(e) => setTargetId(e.target.value)}
          >
            <option value="">{t("diy.selectALocation")}</option>
            {targets.map((item, index) => (
              <option key={item.id} value={item.id} disabled={item.edit_locked}>
                {type === "rooms"
                  ? item.name
                  : t("diy.wallLabel", {
                      number: index + 1,
                      length: wallSides(item, doc.layout.rooms)
                        .map((s) => s.room)
                        .join(" / "),
                    })}
                {item.edit_locked ? " " + t("diy.locked") : ""}
              </option>
            ))}
          </select>
        </label>
      )}
      {target && type === "walls" && (
        <label>
          {t("diy.applyTo")}
          <select
            aria-label={t("diy.wallCoverage")}
            value={side}
            onChange={(e) => setSide(e.target.value)}
          >
            {wallSides(target, doc.layout.rooms).map((s) => (
              <option key={s.side} value={s.side}>
                {s.label} {t("diy.side")} {s.room}
              </option>
            ))}
            <option value="both">{t("diy.entireWallBothSides")}</option>
          </select>
        </label>
      )}
      <button
        className="primary-button"
        disabled={!target || target.edit_locked}
        onClick={() =>
          onApply({
            jobId,
            materialId: material.id,
            category,
            edit: true,
            targetId,
            side,
          })
        }
      >
        {t("diy.applyAndView")}
      </button>
    </Modal>
  );
}
