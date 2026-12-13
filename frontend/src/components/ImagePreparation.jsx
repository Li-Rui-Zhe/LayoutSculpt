import { useLayoutEffect, useRef, useState } from "react";
import Modal from "./Modal.jsx";

export default function ImagePreparation({ file, preview, onApply, onClose }) {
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
      const height = (image.naturalHeight * (100 - crop.top - crop.bottom)) / 100;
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
      setError("无法绘制预览，请重新选择图片。");
    }
  }, [preview, crop, angle]);

  function apply() {
    const output = canvas.current;
    setSaving(true);
    output.toBlob((blob) => {
      if (canvas.current !== output) return;
      setSaving(false);
      if (!blob?.size) {
        setError("图片导出失败，请调整裁剪范围后重试。");
        return;
      }
      onApply(
        new File([blob], file.name.replace(/\.[^.]+$/, "-已整理.png"), {
          type: "image/png",
        }),
      );
    }, "image/png");
  }
  return (
    <Modal title="整理户型图" onClose={onClose} className="workspace-help">
      <p>拖动滑块裁去边框，调整角度校正倾斜。确认后替换待上传的图片。</p>
      <canvas
        ref={canvas}
        aria-label="裁剪与旋转预览"
        className="image-crop-preview"
      />
      <div className="image-crop-controls">
        {Object.entries({
          left: "左侧",
          right: "右侧",
          top: "顶部",
          bottom: "底部",
        }).map(([key, label]) => (
          <label key={key}>
            {label}裁去 {crop[key]}%
            <input
              aria-label={`${label}裁剪`}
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
        旋转角度（°）{" "}
        <input
          aria-label="图片旋转角度"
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
      {error && <p role="alert">{error}</p>}
      <button
        className="primary-button"
        disabled={saving || !!error}
        onClick={apply}
      >
        {saving ? "正在处理…" : "使用处理后的图片"}
      </button>
    </Modal>
  );
}
