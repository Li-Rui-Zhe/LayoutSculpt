import { useTranslation } from "react-i18next";
import { displayApiError, localError } from "../apiErrors.js";
import { useEffect, useRef, useState } from "react";
import {
  PAINT_SIZE,
  canvasPoint,
  paintMark,
  readArtwork,
  writeArtwork,
} from "./paintTools.js";

async function loadImage(source) {
  const image = new Image();
  const objectUrl = source instanceof Blob ? URL.createObjectURL(source) : null;
  try {
    image.src = objectUrl || source;
    await image.decode();
    return image;
  } finally {
    if (objectUrl) URL.revokeObjectURL(objectUrl);
  }
}

function newLayer() {
  const sheet = document.createElement("canvas");
  sheet.width = sheet.height = PAINT_SIZE;
  return sheet;
}

function copyLayer(layer) {
  const copy = newLayer();
  copy.getContext("2d").drawImage(layer, 0, 0);
  return copy;
}

function restoreLayer(layer, copy) {
  const ctx = layer.getContext("2d");
  ctx.save();
  ctx.globalCompositeOperation = "copy";
  ctx.drawImage(copy, 0, 0);
  ctx.restore();
}

const png = (sheet) =>
  new Promise((resolve, reject) =>
    sheet.toBlob(
      (blob) =>
        blob
          ? resolve(blob)
          : reject(localError("surfaces.canvasEncodingFailed")),
      "image/png",
    ),
  );

export default function SurfacePainter({
  category,
  seed,
  onPreview,
  onError,
  disabled,
}) {
  const { t } = useTranslation();
  const canvas = useRef(null),
    base = useRef(null),
    gesture = useRef(null),
    history = useRef({ past: [], future: [] }),
    version = useRef(0);
  const [tool, setTool] = useState("brush"),
    [color, setColor] = useState("#8a7159"),
    [width, setWidth] = useState(20),
    [opacity, setOpacity] = useState(1),
    [wrap, setWrap] = useState(true);
  const [ready, setReady] = useState(false),
    [message, setMessage] = useState(""),
    [revision, setRevision] = useState(0);
  const previewCallback = useRef(onPreview);
  previewCallback.current = onPreview;
  // The visible canvas only holds ink. Its CSS background shows the base,
  // so erasing and drawing need no full-canvas composite during a stroke.
  function publish(save) {
    const overlay = canvas.current;
    const sheet = newLayer();
    const ctx = sheet.getContext("2d");
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, PAINT_SIZE, PAINT_SIZE);
    if (base.current) ctx.drawImage(base.current, 0, 0, PAINT_SIZE, PAINT_SIZE);
    ctx.drawImage(overlay, 0, 0);
    const image = png(sheet);
    // Mark the parent preview pending immediately, before PNG encoding finishes.
    previewCallback.current(image);
    if (save) {
      const current = ++version.current;
      setRevision(current);
      const baseUrl = base.current?.src || null;
      const record = Promise.all([image, png(overlay)]).then(
        ([image, overlay]) => ({
          image,
          overlay,
          base: baseUrl,
        }),
      );
      void writeArtwork(category, record).catch(() => {
        if (current === version.current)
          setMessage({ localKey: "surfaces.browserDraftSaveFailedSaveTo" });
      });
    } else {
      // The parent reports encoding errors when synchronizing the preview.
      image.catch(() => {});
    }
  }
  function remember() {
    const stack = history.current;
    const copy = copyLayer(canvas.current);
    stack.past.push(copy);
    if (stack.past.length > 16) stack.past.shift();
    stack.future = [];
    return copy;
  }
  useEffect(() => {
    let live = true;
    setReady(false);
    setMessage("");
    history.current = { past: [], future: [] };
    const sheet = canvas.current;
    const ctx = sheet.getContext("2d");
    ctx.clearRect(0, 0, PAINT_SIZE, PAINT_SIZE);
    sheet.style.backgroundImage = "";
    base.current = null;
    (async () => {
      try {
        const saved = seed ? null : await readArtwork(category);
        const url = seed?.url || saved?.base;
        const [background, overlay] = await Promise.all([
          url ? loadImage(url) : null,
          saved?.overlay ? loadImage(saved.overlay) : null,
        ]);
        if (!live) return;
        base.current = background;
        if (background)
          sheet.style.backgroundImage = `url("${background.src}")`;
        if (overlay) ctx.drawImage(overlay, 0, 0);
        publish(!!seed);
        setReady(true);
      } catch (e) {
        if (live) {
          setMessage(e);
          onError?.(e);
          setReady(true);
        }
      }
    })();
    return () => {
      live = false;
      version.current++;
      cancelAnimationFrame(gesture.current?.frame);
      gesture.current = null;
    };
  }, [category, seed]);
  const point = (rect, event) =>
    canvasPoint(rect, event.clientX, event.clientY);
  function start(event) {
    if (!ready || disabled || gesture.current || event.button !== 0) return;
    event.preventDefault();
    const sheet = canvas.current;
    sheet.setPointerCapture(event.pointerId);
    const snapshot = remember();
    const p = point(sheet.getBoundingClientRect(), event);
    const options = { tool, color, width, opacity, wrap };
    gesture.current = {
      pointerId: event.pointerId,
      start: p,
      last: p,
      options,
      frame: 0,
      snapshot: tool === "brush" || tool === "eraser" ? null : snapshot,
    };
    paintMark(sheet.getContext("2d"), p, p, options);
  }
  function drawShape(g) {
    g.frame = 0;
    restoreLayer(canvas.current, g.snapshot);
    paintMark(canvas.current.getContext("2d"), g.start, g.last, g.options);
  }
  function updateStroke(event) {
    const g = gesture.current;
    if (!g || g.pointerId !== event.pointerId) return;
    const sheet = canvas.current;
    const rect = sheet.getBoundingClientRect();
    if (g.snapshot) {
      const p = point(rect, event);
      if (p.x === g.last.x && p.y === g.last.y) return;
      g.last = p;
      if (!g.frame) g.frame = requestAnimationFrame(() => drawShape(g));
    } else {
      const samples = event.nativeEvent.getCoalescedEvents?.() || [];
      const ctx = sheet.getContext("2d");
      function add(sample) {
        const p = point(rect, sample);
        if (p.x !== g.last.x || p.y !== g.last.y) {
          paintMark(ctx, g.last, p, g.options);
          g.last = p;
        }
      }
      for (const sample of samples) add(sample);
      add(event);
    }
  }
  function end(event) {
    const g = gesture.current;
    if (!g || g.pointerId !== event.pointerId) return;
    if (event.type === "pointerup") updateStroke(event);
    if (g.frame) {
      cancelAnimationFrame(g.frame);
      drawShape(g);
    }
    gesture.current = null;
    publish(true);
  }
  const undo = (redo = false) => {
    if (disabled || gesture.current) return;
    const stack = history.current,
      from = redo ? stack.future : stack.past,
      to = redo ? stack.past : stack.future;
    if (!from.length) return;
    to.push(copyLayer(canvas.current));
    restoreLayer(canvas.current, from.pop());
    publish(true);
  };
  return (
    <section
      className="surface-painter"
      aria-label={t("surfaces.materialDrawingCanvas")}
    >
      <div
        className="surface-paint-toolbar"
        aria-label={t("surfaces.drawingTools")}
      >
        {[
          ["brush", t("surfaces.brush")],
          ["eraser", t("surfaces.eraser")],
          ["line", t("surfaces.line")],
          ["rect", t("surfaces.rectangle")],
          ["ellipse", t("surfaces.ellipse")],
        ].map(([id, label]) => (
          <button
            key={id}
            aria-pressed={tool === id}
            onClick={() => setTool(id)}
          >
            {label}
          </button>
        ))}
        <button
          disabled={!history.current.past.length || disabled}
          onClick={() => undo()}
        >
          {t("surfaces.undoStroke")}
        </button>
        <button
          disabled={!history.current.future.length || disabled}
          onClick={() => undo(true)}
        >
          {t("surfaces.redoStroke")}
        </button>
      </div>
      <div className="surface-paint-options">
        <label>
          {t("surfaces.brushColor")}
          <input
            aria-label={t("surfaces.brushColor")}
            type="color"
            value={color}
            onInput={(e) => setColor(e.target.value)}
            onChange={(e) => setColor(e.target.value)}
          />
        </label>
        <label>
          {t("surfaces.width")} {width}
          <input
            aria-label={t("surfaces.brushWidth")}
            type="range"
            min="1"
            max="100"
            value={width}
            onChange={(e) => setWidth(Number(e.target.value))}
          />
        </label>
        <label>
          {t("surfaces.opacity")} {Math.round(opacity * 100)}%
          <input
            aria-label={t("surfaces.brushOpacity")}
            type="range"
            min=".1"
            max="1"
            step=".05"
            value={opacity}
            onChange={(e) => setOpacity(Number(e.target.value))}
          />
        </label>
        <label>
          <input
            type="checkbox"
            checked={wrap}
            onChange={(e) => setWrap(e.target.checked)}
          />
          {t("surfaces.wrapStrokes")}
        </label>
      </div>
      <canvas
        ref={canvas}
        width={PAINT_SIZE}
        height={PAINT_SIZE}
        aria-label={t("surfaces.freehandTextureCanvas")}
        onPointerDown={start}
        onPointerMove={updateStroke}
        onPointerUp={end}
        onPointerCancel={end}
        onLostPointerCapture={end}
      />
      <div className="surface-paint-toolbar">
        <button
          disabled={!ready || disabled}
          onClick={() => {
            remember();
            const ctx = canvas.current.getContext("2d");
            ctx.fillStyle = color;
            ctx.fillRect(0, 0, PAINT_SIZE, PAINT_SIZE);
            publish(true);
          }}
        >
          {t("surfaces.fillWithBrushColor")}
        </button>
        <button
          disabled={!ready || disabled}
          onClick={() => {
            remember();
            canvas.current
              .getContext("2d")
              .clearRect(0, 0, PAINT_SIZE, PAINT_SIZE);
            publish(true);
          }}
        >
          {t("surfaces.clearStrokes")}
        </button>
      </div>
      <small>
        {t("surfaces.value10241024DrawWithMouseOr")}
        {revision > 0 ? " " + t("surfaces.updated") : ""}
      </small>
      {message && <p role="status">{displayApiError(message, t)}</p>}
    </section>
  );
}
