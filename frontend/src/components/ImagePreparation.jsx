import { displayApiError } from "../apiErrors.js";
import { useTranslation } from "react-i18next";
import { useLayoutEffect, useRef, useState } from "react";
import Modal from "./Modal.jsx";

export default function ImagePreparation({ file, preview, onApply, onClose }) {
  const { t } = useTranslation();
  const canvas = useRef(null);
  const [crop, setCrop] = useState({ left: 0, top: 0, right: 0, bottom: 0 });
  const [angle, setAngle] = useState(0),
    [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  useLayoutEffect(() => {
    // 直接复用已加载的原图，避免每次拖动都重新解码。
    const image = preview.current;
    try {
      const radians = (angle * Math.PI) / 180;
      const width = (image.naturalWidth * (100 - crop.left - crop.right)) / 100;
      const height =
        (image.naturalHeight * (100 - crop.top - crop.bottom)) / 100;
      const boundsW =
        Math.abs(width * Math.cos(radians)) +
        Math.abs(height * Math.sin(radians));
      const boundsH =
        Math.abs(height * Math.cos(radians)) +
        Math.abs(width * Math.sin(radians));
      const scale = Math.min(1, 4096 / Math.max(boundsW, boundsH));
      const c = canvas.current;
      c.width = Math.max(1, Math.round(boundsW * scale));
      c.height = Math.max(1, Math.round(boundsH * scale));
      const ctx = c.getContext("2d");
      ctx.fillStyle = "white";
      ctx.fillRect(0, 0, c.width, c.height);
      ctx.translate(c.width / 2, c.height / 2);
      ctx.rotate(radians);
      ctx.scale(scale, scale);
      ctx.drawImage(
        image,
        (image.naturalWidth * crop.left) / 100,
        (image.naturalHeight * crop.top) / 100,
        width,
        height,
        -width / 2,
        -height / 2,
        width,
        height,
      );
      setError("");
    } catch {
      setError({ localKey: "utility.cannotDrawPreviewSelectTheImage" });
    }
  }, [preview, crop, angle]);

  function apply() {
    const output = canvas.current;
    setSaving(true);
    output.toBlob((blob) => {
      if (canvas.current !== output) return;
      setSaving(false);
      if (!blob?.size) {
        setError({ localKey: "utility.imageExportFailedAdjustTheCrop" });
        return;
      }
      onApply(
        new File(
          [blob],
          file.name.replace(/\.[^.]+$/, t("utility.preparedPng")),
          {
            type: "image/png",
          },
        ),
      );
    }, "image/png");
  }
  return (
    <Modal
      title={t("utility.prepareFloorPlan")}
      onClose={onClose}
      className="workspace-help"
    >
      <p>{t("utility.useTheSlidersToCropThe")}</p>
      <canvas
        ref={canvas}
        aria-label={t("utility.cropAndRotationPreview")}
        className="image-crop-preview"
      />
      <div className="image-crop-controls">
        {Object.entries({
          left: t("utility.left"),
          right: t("utility.right"),
          top: t("utility.top"),
          bottom: t("utility.bottom"),
        }).map(([key, label]) => (
          <label key={key}>
            {t("utility.cropLabel", { side: label })} {crop[key]}%
            <input
              aria-label={t("utility.cropLabel", { side: label })}
              type="range"
              disabled={saving}
              min="0"
              max="45"
              value={crop[key]}
              onChange={(e) => setCrop({ ...crop, [key]: +e.target.value })}
            />
          </label>
        ))}
      </div>
      <label>
        {t("utility.rotation")}{" "}
        <input
          aria-label={t("utility.imageRotation")}
          type="number"
          disabled={saving}
          min="-180"
          max="180"
          value={angle}
          onChange={(e) => {
            const n = Number(e.target.value);
            if (Number.isFinite(n)) setAngle(Math.min(180, Math.max(-180, n)));
          }}
        />
      </label>
      {error && <p role="alert">{displayApiError(error, t)}</p>}
      <button
        className="primary-button"
        disabled={saving || !!error}
        onClick={apply}
      >
        {saving ? t("utility.processing") : t("utility.applyChanges")}
      </button>
    </Modal>
  );
}
