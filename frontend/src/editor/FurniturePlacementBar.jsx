import { furnitureName } from "../library/furnitureName.js";
import { useTranslation } from "react-i18next";
import { round } from "./geometry.js";

export default function FurniturePlacementBar({ placementTools, rooms, busy }) {
  const { t } = useTranslation();
  const {
    placement,
    placementResult,
    canRotate,
    rotatePlacement,
    autoPlacement,
    confirmPlacement,
    cancelPlacement,
  } = placementTools;
  return (
    <section
      className="furniture-placement-bar"
      aria-label={t("furnishing.furniturePlacement")}
      data-valid={placementResult?.valid ?? true}
    >
      <div>
        <strong>
          {t("furnishing.placing")}{" "}
          {furnitureName(placement.template)}
        </strong>
        <span>
          {placementResult?.item.room_id
            ? `${rooms.find((r) => r.id === placementResult.item.room_id)?.name || ""} · `
            : ""}
          {round(placement.template.width)} × {round(placement.template.depth)}{" "}
          {t("furnishing.m")}{" "}
          {round(placementResult?.item.rotation ?? placement.rotation)}°
        </span>
        <p role="status">
          {placement.suggested && placementResult?.valid
            ? t("furnishing.suggestedPositionFoundConfirmPlacementOr")
            : placementResult?.message ||
              (!canRotate
                ? t("furnishing.moveNearAWallToPreview")
                : t("furnishing.moveToPreviewTheFootprintClick"))}
        </p>
        {!canRotate && (
          <small>{t("furnishing.snapsAndAlignsToNearbyWalls")}</small>
        )}
      </div>
      <div className="furniture-placement-actions">
        <button
          type="button"
          disabled={busy || !canRotate}
          onClick={rotatePlacement}
        >
          {t("furnishing.rotate90")}
        </button>
        <button type="button" disabled={busy} onClick={autoPlacement}>
          {t("furnishing.findSpace")}
        </button>
        <button
          type="button"
          disabled={busy || !placementResult?.valid}
          onClick={() => confirmPlacement()}
        >
          {t("editor.confirmPlacement")}
        </button>
        <button type="button" onClick={cancelPlacement}>
          {t("gaussian.cancel")}
        </button>
      </div>
    </section>
  );
}
