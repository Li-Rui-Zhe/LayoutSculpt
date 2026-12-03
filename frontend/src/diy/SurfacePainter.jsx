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
      (blob) => (blob ? resolve(blob) : reject(Error("画布编码失败"))),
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
          setMessage("浏览器草稿保存失败，请及时保存到素材库。");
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
          setMessage(e.message);
          onError?.(e.message);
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
    <section className="surface-painter" aria-label="材质绘制画布">
      <div className="surface-paint-toolbar" aria-label="绘图工具">
        {[
          ["brush", "画笔"],
          ["eraser", "橡皮擦"],
          ["line", "直线"],
          ["rect", "矩形"],
          ["ellipse", "椭圆"],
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
          撤销笔画
        </button>
        <button
          disabled={!history.current.future.length || disabled}
          onClick={() => undo(true)}
        >
          重做笔画
        </button>
      </div>
      <div className="surface-paint-options">
        <label>
          画笔颜色
          <input
            aria-label="画笔颜色"
            type="color"
            value={color}
            onInput={(e) => setColor(e.target.value)}
            onChange={(e) => setColor(e.target.value)}
          />
        </label>
        <label>
          笔宽 {width}
          <input
            aria-label="画笔宽度"
            type="range"
            min="1"
            max="100"
            value={width}
            onChange={(e) => setWidth(Number(e.target.value))}
          />
        </label>
        <label>
          不透明度 {Math.round(opacity * 100)}%
          <input
            aria-label="画笔不透明度"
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
          跨边续画
        </label>
      </div>
      <canvas
        ref={canvas}
        width={PAINT_SIZE}
        height={PAINT_SIZE}
        aria-label="手绘材质画布"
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
          铺满画笔颜色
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
          清空笔画
        </button>
      </div>
      <small>
        1024 × 1024 · 鼠标或触屏绘制 · 橡皮擦恢复底图 ·
        每次落笔自动同步到右侧预览 · 草稿保存在此浏览器
        {revision > 0 ? " · 已更新" : ""}
      </small>
      {message && <p role="status">{message}</p>}
    </section>
  );
}
