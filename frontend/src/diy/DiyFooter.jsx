import { useTranslation } from "react-i18next";
import { Save } from "lucide-react";
import { api } from "../api.js";
import { json } from "./diyRequests.js";

export function DiyFooter({
  onClose,
  onUse,
  onLibrary,
  saveBeforeUse,
  closeAfterUse,
  useLabel,
  asset,
  baseline,
  busy,
  setPending,
  preserveSize,
  design,
  designRef,
  generating,
  unsaved,
  issues,
  refresh,
  clearAsset,
  inputValid,
  act,
  guard,
  save,
  persist,
}) {
  const { t } = useTranslation();
  return (
    <footer className="diy-footer">
      <span>
        {generating
          ? t("diy.aiGenerating")
          : unsaved
            ? t("diy.unsavedChanges")
            : asset?.status === "ready"
              ? t("diy.version", {
                  name:
                    asset.request?.prompt || asset.request?.reference_id
                      ? t("diy.aiResultSavedToLibraryAutomatically")
                      : t("diy.savedToLibrary"),
                  version: asset.revision,
                })
              : t("diy.saveToReuse")}
      </span>
      {asset && (
        <button
          className="text-button"
          disabled={busy || generating}
          onClick={() =>
            setPending({
              label: t("diy.removeFromLibrary"),
              message: t("diy.removeThisAssetCopiesInLayouts"),
              run: () =>
                act(async () => {
                  await api(`/diy/assets/${asset.id}/archive`, json({}));
                  clearAsset();
                  await refresh();
                }),
            })
          }
        >
          {t("diy.removeFromLibrary")}
        </button>
      )}
      {asset?.status === "ready" && (
        <a href={`/api/diy/assets/${asset.id}/model.glb`} download>
          {t("diy.downloadSavedGlb")}
        </a>
      )}
      <button
        className="secondary-button"
        disabled={busy || generating || !design || !!issues.length}
        onClick={() => save(true)}
      >
        {t("diy.saveAsNewAsset")}
      </button>
      <button
        className={onUse ? "secondary-button" : "primary-button"}
        data-diy-save
        disabled={busy || generating || !design || !!issues.length}
        onClick={() => save()}
        title={
          busy
            ? t("diy.processingPleaseWait")
            : generating
              ? t("diy.aiResultsSaveAutomatically")
              : !design
                ? t("diy.generateOrCreateAnAssetFirst")
                : issues[0] ||
                  (unsaved
                    ? t("diy.saveChangesToLibrary")
                    : t("diy.savedEditPropertiesToSaveAgain"))
        }
      >
        <Save size={14} />
        {busy
          ? t("utility.processing")
          : unsaved
            ? t("diy.saveChanges")
            : asset?.status === "ready"
              ? t("diy.saved")
              : t("diy.saveAsset")}
      </button>
      {onUse && (
        <button
          className="primary-button"
          disabled={busy || generating || !design || !!issues.length}
          onClick={() => {
            if (inputValid())
              act(async () => {
                const current = structuredClone(designRef.current);
                if (
                  saveBeforeUse &&
                  (JSON.stringify(current) !== baseline ||
                    asset?.status !== "ready")
                ) {
                  await persist(current);
                }
                await onUse(current, { preserveSize });
                if (closeAfterUse) onClose();
              });
          }}
        >
          {busy
            ? t("utility.processing")
            : saveBeforeUse && !unsaved && asset?.status === "ready"
              ? t("diy.chooseFurniturePlacement")
              : useLabel}
        </button>
      )}
      {onLibrary && asset?.status === "ready" && (
        <button
          className="text-button"
          disabled={busy || generating}
          onClick={() =>
            guard(
              () => onLibrary(asset.id),
              t("diy.discardChangesAndViewLibrary"),
            )
          }
        >
          {t("diy.viewInLibrary")}
        </button>
      )}
    </footer>
  );
}
