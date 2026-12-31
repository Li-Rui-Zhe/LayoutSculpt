import { useTranslation } from "react-i18next";
import { useEffect, useRef, useState } from "react";
import { RotateCcw, RotateCw } from "lucide-react";
import NumberField from "./NumberField.jsx";
import { normalizeRotation } from "./geometry.js";

export default function RotationControl({
  value,
  onChange,
  onPreview,
  onFinish,
  onCancel,
  scene = false,
  compact = false,
  disabled = false,
}) {
  const { t } = useTranslation();
  const [sliding, setSliding] = useState(null);
  const gesture = useRef(null);
  const latest = useRef({ onCancel });
  latest.current = { onCancel };
  useEffect(
    () => () => {
      if (gesture.current !== null) latest.current.onCancel?.();
    },
    [],
  );
  const finish = () => {
    if (gesture.current === null) return;
    const angle = gesture.current;
    gesture.current = null;
    setSliding(null);
    (onFinish || onChange)(angle);
  };
  const cancel = () => {
    if (gesture.current === null) return;
    gesture.current = null;
    setSliding(null);
    onCancel?.();
  };
  const angle = sliding ?? normalizeRotation(value);
  return (
    <section
      className={`rotation-control ${compact ? "rotation-compact" : ""}`}
      aria-label={
        compact
          ? t("structure.quickFurnitureRotation")
          : t("structure.furnitureRotation")
      }
    >
      <div className="rotation-presets">
        {[-90, -45, 45, 90].map((delta) => (
          <button
            key={delta}
            type="button"
            disabled={disabled}
            aria-label={t("structure.rotateByDegrees", {
              direction: delta < 0 ? t("structure.left") : t("structure.right"),
              degrees: Math.abs(delta),
            })}
            onClick={() => onChange(value + delta)}
          >
            {delta < 0 ? (
              <RotateCcw size={13} aria-hidden="true" />
            ) : (
              <RotateCw size={13} aria-hidden="true" />
            )}
            {Math.abs(delta)}°
          </button>
        ))}
      </div>
      <label className="rotation-slider">
        <span>
          {compact
            ? t("structure.orientation")
            : t("structure.dragSliderToAdjustOrientation")}{" "}
          <output>{Math.round(angle)}°</output>
        </span>
        <input
          type="range"
          min="0"
          max="360"
          step="1"
          value={angle}
          disabled={disabled}
          aria-label={
            compact
              ? t("structure.rotationIncrement")
              : t("structure.slideToRotate")
          }
          aria-valuetext={t("structure.degrees", {
            degrees: Math.round(angle),
          })}
          onPointerDown={(e) => {
            e.currentTarget.setPointerCapture(e.pointerId);
          }}
          onChange={(e) => {
            const next = Number(e.target.value);
            gesture.current = next;
            setSliding(next);
            onPreview?.(next);
          }}
          onPointerUp={finish}
          onPointerCancel={cancel}
          onLostPointerCapture={cancel}
          onBlur={finish}
          onKeyUp={(e) => {
            if (
              [
                "ArrowLeft",
                "ArrowRight",
                "ArrowUp",
                "ArrowDown",
                "Home",
                "End",
                "PageUp",
                "PageDown",
              ].includes(e.key)
            )
              finish();
          }}
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              e.preventDefault();
              e.stopPropagation();
              cancel();
            }
          }}
        />
      </label>
      {!compact && (
        <>
          <details className="rotation-exact">
            <summary>{t("structure.enterExactAngle")}</summary>
            <NumberField
              label={t("structure.rotationAngle")}
              value={normalizeRotation(value)}
              min={-360}
              max={360}
              unit="°"
              normalize={normalizeRotation}
              onCommit={onChange}
            />
            <button
              type="button"
              disabled={disabled}
              onClick={() => onChange(0)}
            >
              {t("structure.resetTo0")}
            </button>
          </details>
          <p className="field-note">
            {scene
              ? t("structure.clickArrowsToTurnOrDrag")
              : t("structure.clickArrowsOrDragToAdjust")}
          </p>
        </>
      )}
    </section>
  );
}
