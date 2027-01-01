import { displayApiError, localError } from "../apiErrors.js";
import { useTranslation } from "react-i18next";
import { useState } from "react";
import {
  calibrate,
  differentDirection,
  referenceLength,
  dimensionStatus,
} from "./dimensions.js";

export function DimensionStatus({ layout }) {
  const { t } = useTranslation();
  const status = dimensionStatus(layout);
  return (
    <details className="dimension-status">
      <summary>{t("editor.dimensionSource", { source: status.label })}</summary>
      <p>
        {status.detail} {t("editor.enterAReferenceLengthUnderStructure")}
      </p>
      {layout.dimension_basis?.anchors?.map((anchor) => (
        <p key={anchor.wall_id} className="field-note">
          {t("editor.referenceWall", {
            wall: anchor.wall_id,
            length: anchor.meters,
          })}{" "}
          ·
          {anchor.source === "measured"
            ? t("editor.userEnteredSiteMeasurement")
            : t("editor.userEnteredDrawingDimension")}
        </p>
      ))}
    </details>
  );
}

export default function DimensionCalibration({ document, wall, onApply }) {
  const { t } = useTranslation();
  const [length, setLength] = useState("");
  const [source, setSource] = useState("drawing");
  const [second, setSecond] = useState("");
  const [secondLength, setSecondLength] = useState("");
  const [message, setMessage] = useState("");
  const candidates = document.layout.walls.filter(
    (w) => !w.edit_hidden && w.id !== wall.id && differentDirection(wall, w),
  );
  return (
    <details className="edit-advanced">
      <summary>{t("editor.calibratePlanUsingReferenceLength")}</summary>
      <p>
        {t("editor.currentWallLength")} {referenceLength(wall).toFixed(3)}{" "}
        {t("editor.mMeasureBetweenTheSameEndpoints")}
      </p>
      <label className="edit-label">
        {t("editor.lengthSource")}
        <select
          aria-label={t("editor.calibrationLengthSource")}
          value={source}
          onChange={(e) => setSource(e.target.value)}
        >
          <option value="drawing">{t("editor.drawingDimension")}</option>
          <option value="measured">{t("editor.siteMeasurement")}</option>
        </select>
      </label>
      <label className="edit-label">
        {t("editor.actualReferenceWallLengthM")}
        <input
          aria-label={t("editor.actualReferenceWallLength")}
          type="number"
          min="0.1"
          max="60"
          step="0.001"
          placeholder={t("editor.enterKnownLength")}
          value={length}
          onChange={(e) => {
            setLength(e.target.value);
            setMessage("");
          }}
        />
      </label>
      <label className="edit-label">
        {t("editor.crossCheckAnotherDirectionOptional")}
        <select
          aria-label={t("editor.secondReferenceWall")}
          value={second}
          onChange={(e) => {
            setSecond(e.target.value);
            setSecondLength("");
            setMessage("");
          }}
        >
          <option value="">{t("editor.calibrateWithOneLengthFirst")}</option>
          {candidates.map((w) => (
            <option value={w.id} key={w.id}>
              {w.name || w.id} {t("editor.current")}{" "}
              {referenceLength(w).toFixed(3)} m
            </option>
          ))}
        </select>
      </label>
      {second && (
        <label className="edit-label">
          {t("editor.secondActualLengthM")}
          <input
            aria-label={t("editor.secondActualLength")}
            type="number"
            min="0.1"
            max="60"
            step="0.001"
            value={secondLength}
            onChange={(e) => {
              setSecondLength(e.target.value);
              setMessage("");
            }}
          />
        </label>
      )}
      <p className="field-note">
        {t("editor.rescalesThePlanAndObjectPositions")}
      </p>
      <button
        disabled={!length.trim() || (second && !secondLength.trim())}
        onClick={() => {
          try {
            const next = calibrate(
              document,
              referenceLength(wall),
              Number(length),
              {
                wallId: wall.id,
                source,
                secondWallId: second,
                secondActual: Number(secondLength),
              },
            );
            if (onApply(next) !== true)
              throw localError("editor.finishDraggingOrWaitForSaving");
            setMessage({
              localKey: "editor.calibratedFurnitureDimensionsPreservedCheckPlacement",
            });
          } catch (error) {
            setMessage(error);
          }
        }}
      >
        {t("editor.applyCalibration")}
      </button>
      {message && <p role="status">{displayApiError(message, t)}</p>}
    </details>
  );
}
