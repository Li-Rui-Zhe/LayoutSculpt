import { useTranslation } from "react-i18next";
import ImageCompare from "../components/ImageCompare.jsx";
import { Sparkles, Plus, Armchair, Box } from "lucide-react";
import DiyPreview from "./DiyPreview.jsx";
import { designIssues } from "./design.js";
import { sameDesign } from "./draftRecovery.js";

export function DiyWorkbench({
  workbench,
  snapshotRef,
  root,
  recoverable,
  draftOffline,
  compareBase,
  setCompareBase,
  asset,
  partId,
  setPartId,
  setError,
  busy,
  design,
  generating,
  draftSync,
  commit,
  resolveRecovery,
  focusPrompt,
  dimensions,
  startTemplate,
}) {
  const { t } = useTranslation();
  return (
    <section ref={workbench} className="diy-workbench">
      <div className="diy-canvas-heading">
        <span>
          <Box size={16} />
          {t("diy.value3DPreview")}
        </span>
        <small>
          <i />
          {design ? t("diy.liveEditing") : t("diy.yourDesignSpace")}
        </small>
      </div>
      {recoverable && (
        <details className="diy-draft-choice">
          <summary>{t("diy.anotherUnsavedDraftReviewOptions")}</summary>
          <p>{t("diy.thisDraftDiffersFromYourCurrent")}</p>
          <button
            disabled={busy || generating}
            onClick={() => resolveRecovery(true)}
          >
            {t("diy.restoreDraftAndEdit")}
          </button>
          <button
            disabled={busy || generating || !design}
            onClick={() => resolveRecovery(false)}
          >
            {t("diy.keepCurrentWork")}
          </button>
          {recoverable.remoteDocument &&
            !sameDesign(recoverable.document, recoverable.remoteDocument) &&
            !sameDesign(design, recoverable.remoteDocument) && (
              <button
                disabled={busy || generating}
                onClick={() => resolveRecovery(true, true)}
              >
                {t("diy.restoreServerDraft")}
              </button>
            )}
        </details>
      )}
      {draftOffline && (
        <p role="status">{t("diy.disconnectedKeepEditingSyncResumesWhen")}</p>
      )}
      {draftSync.error && <p role="alert">{draftSync.error}</p>}
      {asset?.request?.base && (
        <button
          aria-pressed={compareBase}
          onClick={() => setCompareBase(!compareBase)}
        >
          {compareBase ? t("diy.backToAiEdit") : t("diy.beforeAiEdit")}
        </button>
      )}
      {design && !compareBase && asset?.request?.reference_id && (
        <ImageCompare
          title={t("diy.compareReferenceAndFurniture")}
          sources={[`/api/diy/references/${asset.request.reference_id}.png`]}
          sourceLabel={t("diy.originalFurnitureReference")}
          result={() => snapshotRef.current?.()}
          resultLabel={t("diy.currentFurniture")}
        />
      )}
      <DiyPreview
        snapshotRef={snapshotRef}
        emptyContent={
          <div className="diy-canvas-welcome">
            <div className="diy-welcome-symbol">
              <Armchair size={42} strokeWidth={1.3} />
              <Sparkles size={16} />
            </div>
            <h2>{t("diy.whatWouldYouLikeToMake")}</h2>
            <p>{t("diy.describeTheShapeDimensionsAndMaterials")}</p>
            <div className="diy-start-options">
              <button
                className="primary-button"
                disabled={busy || generating}
                onClick={focusPrompt}
              >
                <Sparkles size={15} /> {t("diy.describeFurniture")}
              </button>
              <button
                className="secondary-button"
                disabled={busy || generating}
                onClick={() => startTemplate("cabinet")}
              >
                {t("diy.tryAnEntryCabinet")} <Plus size={14} />
              </button>
            </div>
          </div>
        }
        assetKey={asset?.id || "draft"}
        design={compareBase ? asset.request.base : design}
        selected={compareBase ? null : partId}
        onTransform={
          compareBase || busy || generating
            ? undefined
            : (id, change) => {
                const next = structuredClone(design),
                  p = next.parts.find((p) => p.id === id);
                if (!p || p.edit_locked) return false;
                Object.assign(p, change);
                const errors = designIssues(next);
                if (errors.length) {
                  setError(errors[0]);
                  return false;
                }
                commit(next);
                return true;
              }
        }
        onSelect={(id) => {
          if (
            !root.current?.querySelector(
              'input:invalid, input[aria-invalid="true"]',
            )
          )
            setPartId(id);
          else setError({ localKey: "diy.correctTheCurrentPartValuesBefore" });
        }}
      />
      <div className="diy-status">
        <span>
          {dimensions
            ? t("diy.partsM", {
                parts: design.parts.length,
                size: dimensions.map((n) => n.toFixed(2)).join(" × "),
              })
            : t("diy.generateOrSelectAnAsset")}
        </span>
        <span>{t("diy.roundedPanelCylindricalAndUpholsteredParts")}</span>
      </div>
    </section>
  );
}
