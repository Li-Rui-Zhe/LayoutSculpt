import { useTranslation } from "react-i18next";
import { useEffect, useMemo, useRef, useState } from "react";
import { openingNames, round, wallLength } from "./geometry.js";
import {
  openingGaps,
  openingPosition,
  validateOpening,
} from "./openingPlacement.js";

const numeric = (value) => (value.trim() === "" ? NaN : Number(value));

export default function OpeningComposer({
  layout,
  wallId,
  kind,
  anchor,
  onPreview,
  onAdd,
  onCancel,
}) {
  const { t } = useTranslation();
  const wall = layout.walls.find((item) => item.id === wallId);
  const [values, setValues] = useState(() => ({
    width: kind === "window" ? "1.2" : "0.9",
    height: kind === "window" ? "1.2" : "2.1",
    bottom: kind === "window" ? "0.9" : "0",
    offset: String(
      openingPosition(layout, wall, kind === "window" ? 1.2 : 0.9),
    ),
    angle: "90",
    door_leaf: true,
    hinge: "start",
    swing: "left",
  }));
  const heading = useRef(null);
  useEffect(() => {
    heading.current?.focus({ preventScroll: true });
    if (window.matchMedia("(max-width: 980px)").matches)
      heading.current?.scrollIntoView({ block: "center", behavior: "smooth" });
  }, []);
  useEffect(() => {
    setValues((current) => ({
      ...current,
      offset: String(openingPosition(layout, wall, numeric(current.width))),
    }));
  }, [wallId]);
  useEffect(() => {
    if (!wall || !anchor || anchor.wallId !== wallId) return;
    setValues((current) => {
      const width = numeric(current.width);
      if (!Number.isFinite(width)) return current;
      return {
        ...current,
        offset: String(
          round(
            Math.max(
              0,
              Math.min(wallLength(wall) - width, anchor.offset - width / 2),
            ),
          ),
        ),
      };
    });
  }, [anchor]);
  const opening = useMemo(
    () => ({
      wall_id: wallId,
      kind,
      offset: numeric(values.offset),
      width: numeric(values.width),
      height: numeric(values.height),
      bottom: kind === "window" ? numeric(values.bottom) : 0,
      ...(kind === "door"
        ? {
            door_leaf: values.door_leaf,
            hinge: values.hinge,
            swing: values.swing,
            angle: values.door_leaf ? numeric(values.angle) : 90,
          }
        : {}),
    }),
    [values, wallId, kind],
  );
  const errors = useMemo(
    () => validateOpening(layout, opening),
    [layout, opening],
  );
  useEffect(() => {
    onPreview({ opening, valid: errors.length === 0 });
  }, [opening, errors, onPreview]);
  const gaps = openingGaps(layout, wall);
  const largest = gaps.reduce(
    (best, gap) =>
      gap.end - gap.start > (best?.end - best?.start || 0) ? gap : best,
    null,
  );
  const change = (key, value) =>
    setValues((current) => ({ ...current, [key]: value }));
  const field = (label, key, min, max, unit = "m") => (
    <label className="edit-number">
      <span>{label}</span>
      <div>
        <input
          aria-label={label}
          type="number"
          required
          step="any"
          min={min}
          max={max}
          value={values[key]}
          aria-invalid={
            !Number.isFinite(numeric(values[key])) ||
            numeric(values[key]) < min ||
            numeric(values[key]) > max
          }
          onChange={(event) => change(key, event.target.value)}
        />
        <small>{unit}</small>
      </div>
    </label>
  );
  return (
    <div
      className="edit-section opening-composer"
      role="region"
      aria-label={t("openings.newSettings", { type: openingNames[kind] })}
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          event.stopPropagation();
          onCancel();
        }
      }}
    >
      <h3 ref={heading} tabIndex={-1}>
        {t("openings.editOpening", { type: openingNames[kind] })}
      </h3>
      <p className="opening-wall-info">
        {t("live.wall")} {layout.walls.indexOf(wall) + 1} {t("openings.length")}{" "}
        {wall ? round(wallLength(wall)) : "—"} {t("openings.mHeight")}{" "}
        {wall?.height ?? "—"} m
      </p>
      <p className="field-note">
        {t("openings.dashedLinesShowTheProposedPosition")}
      </p>
      <div className="edit-number-grid">
        {field(t("openings.openingWidth"), "width", 0.1, 60)}
        {field(t("openings.openingHeight"), "height", 0.1, 4.5)}
        {field(
          t("openings.fromWallStart"),
          "offset",
          0,
          wall ? wallLength(wall) : 60,
        )}
        {kind === "window" && field(t("editor.sillHeight"), "bottom", 0, 3)}
      </div>
      <div className="opening-space-info">
        <strong>
          {t("openings.availableWallSection")}
          {largest
            ? " " +
              t("openings.upToM", {
                length: round(largest.end - largest.start),
              })
            : " " + t("openings.noSpace")}
        </strong>
        <p>
          {gaps.length
            ? gaps.map((gap) => `${gap.start}–${gap.end} m`).join("；")
            : t("openings.openingsFillThisWallChooseAnother")}
        </p>
        <button
          className="secondary-button full-width"
          disabled={!largest || largest.end - largest.start < 0.1}
          onClick={() => {
            const width =
              Math.floor(
                Math.min(
                  Number.isFinite(opening.width) && opening.width >= 0.1
                    ? opening.width
                    : 0.9,
                  largest.end - largest.start,
                ) * 1000,
              ) / 1000;
            setValues((current) => ({
              ...current,
              width: String(width),
              offset: String(
                round(
                  largest.start +
                    Math.min(
                      0.05,
                      Math.max(0, (largest.end - largest.start - width) / 2),
                    ),
                ),
              ),
            }));
          }}
        >
          {t("openings.fitAvailableSpace")}
        </button>
      </div>
      {kind === "door" && (
        <details className="opening-door-options">
          <summary>{t("openings.doorLeafAndSwing")}</summary>
          <label className="edit-label">
            {t("openings.doorLeaf")}
            <select
              aria-label={t("openings.doorLeaf")}
              value={values.door_leaf ? "on" : "off"}
              onChange={(e) => change("door_leaf", e.target.value === "on")}
            >
              <option value="on">{t("openings.installDoorLeaf")}</option>
              <option value="off">{t("openings.openingOnly")}</option>
            </select>
          </label>
          {values.door_leaf && (
            <>
              <label className="edit-label">
                {t("openings.hingeSide")}
                <select
                  aria-label={t("openings.hingeSide")}
                  value={values.hinge}
                  onChange={(e) => change("hinge", e.target.value)}
                >
                  <option value="start">{t("openings.nearWallStart")}</option>
                  <option value="end">{t("openings.nearWallEnd")}</option>
                </select>
              </label>
              <label className="edit-label">
                {t("openings.openingDirection")}
                <select
                  aria-label={t("openings.openingDirection")}
                  value={values.swing}
                  onChange={(e) => change("swing", e.target.value)}
                >
                  <option value="left">{t("openings.counterclockwise")}</option>
                  <option value="right">{t("openings.clockwise")}</option>
                </select>
              </label>
              {field(t("openings.openingAngle"), "angle", 0, 110, "°")}
            </>
          )}
        </details>
      )}
      <div
        className={`opening-feedback ${errors.length ? "invalid" : "valid"}`}
        aria-live="polite"
      >
        {errors.length ? (
          errors.map((error) => <p key={error}>{error}</p>)
        ) : (
          <p>{t("openings.positionAndSizeAreValidConfirm")}</p>
        )}
      </div>
      <div className="opening-composer-actions">
        <button className="secondary-button" onClick={onCancel}>
          {t("openings.cancelAddition")}
        </button>
        <button
          className="primary-button"
          disabled={!!errors.length}
          onClick={() => onAdd(opening)}
        >
          {t("openings.addOpening", { type: openingNames[kind] })}
        </button>
      </div>
      <p className="field-note">{t("openings.addOrCancelBeforeSavingThe")}</p>
    </div>
  );
}
