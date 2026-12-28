import ImageCompare from "../../components/ImageCompare.jsx";
import { useEffect, useRef, useState } from "react";
import {
  Scan,
  Camera,
  ImagePlus,
  FolderOpen,
  Download,
  History,
  Upload,
  CloudUpload,
  Box,
  Library,
  Pencil,
  Save,
} from "lucide-react";
import GaussianHistory from "./GaussianHistory.jsx";
import GaussianPreview from "./GaussianPreview.jsx";
import PhotoProgress from "./PhotoProgress.jsx";
import { exportAsset, maxFileBytes, readAsset } from "./asset.js";
import {
  reconstructCapture,
  reconstructPhoto,
  reviewEvidence,
} from "./capture.js";
import { getFile, listAssets, removeAsset, saveAsset } from "./storage.js";
import { api } from "../../api.js";
import "./gaussian.css";

const sample = {
  name: "青绿扶手椅示例",
  file: "teal-armchair.splat",
  source: "单图生成示例",
};
const loadingSample = "正在读取示例…";
const defaults = { height: 0.8, turn: 0, tilt: 0 };

function centimeters(meters) {
  return String(Number((meters * 100).toFixed(10)));
}

function validCentimeters(value) {
  return Number(value) >= 1 && Number(value) <= 2000;
}

export default function GaussianStudio({ onLibrary }) {
  const [asset, setAsset] = useState(null),
    [settings, setSettings] = useState(defaults);
  const [heightCm, setHeightCm] = useState(centimeters(defaults.height)),
    [name, setName] = useState(""),
    [savedItem, setSavedItem] = useState(null);
  const [dragging, setDragging] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [mode, setMode] = useState("single"),
    [source, setSource] = useState("");
  const [busy, setBusy] = useState("正在读取历史记录…"),
    [error, setError] = useState(""),
    [notice, setNotice] = useState("");
  const [clockwise, setClockwise] = useState(null),
    [elevation, setElevation] = useState(null);
  const [capture, setCapture] = useState(null);
  const [photoProgressId, setPhotoProgressId] = useState(null);
  const single = capture?.kind === "single";
  const [feedback, setFeedback] = useState("");
  const [otherVersion, setOtherVersion] = useState(null);
  const [showingNew, setShowingNew] = useState(false);
  const snapshotRef = useRef(null);
  const sampleAsset = useRef(null);
  const workbench = useRef(null);
  const upload = useRef(null),
    photo = useRef(null),
    photos = useRef(null),
    active = useRef(null);
  const validHeight = validCentimeters(heightCm);
  const canSave = asset && name.trim() && validHeight && !busy;
  function install(
    next,
    label,
    origin,
    item = null,
    pose = null,
    inputs = null,
  ) {
    setCapture(inputs);
    setOtherVersion(null);
    setShowingNew(false);
    setFeedback("");
    const size = Number(
      Math.max(0.01, Math.min(20, next.max[1] - next.min[1])).toFixed(3),
    );
    const transform = pose || { ...defaults, height: size };
    setAsset(next);
    setName(label);
    setSource(origin);
    setSavedItem(item);
    setSettings(transform);
    setHeightCm(centimeters(transform.height));
  }
  async function run(label, operation) {
    active.current?.abort();
    const controller = new AbortController();
    active.current = controller;
    setBusy(label);
    setError("");
    setNotice("");
    try {
      await operation(controller.signal);
    } catch (e) {
      if (!controller.signal.aborted)
        setError(e.message || "操作未完成，请重试。");
    } finally {
      if (active.current === controller) {
        active.current = null;
        setBusy("");
        setPhotoProgressId(null);
      }
    }
  }
  async function loadSample(signal) {
    if (!sampleAsset.current) {
      const response = await fetch(`/gaussian/${sample.file}`, { signal });
      if (!response.ok) throw Error(`${sample.name}读取失败，请重试。`);
      const buffer = await response.arrayBuffer();
      signal.throwIfAborted();
      sampleAsset.current = readAsset(buffer, sample.file);
    }
    install(sampleAsset.current, sample.name, sample.source);
  }
  useEffect(() => {
    run("正在读取历史记录…", async (signal) => {
      try {
        const all = await listAssets();
        signal.throwIfAborted();
        if (all.length) return await restore(all[0], signal);
      } catch {
        signal.throwIfAborted();
        setError("无法恢复上次的作品，请打开历史记录查看其他作品。");
      }
      setBusy(loadingSample);
      await loadSample(signal);
    });
    return () => {
      active.current?.abort();
      active.current = null;
    };
  }, []);
  async function installGenerated(result, label, origin, signal) {
    signal.throwIfAborted();
    const next = readAsset(result.buffer, "generated.splat");
    install(next, label, origin, null, defaults, result.capture);
    await remember(signal, {
      asset: next,
      name: label,
      source: origin,
      settings: defaults,
      capture: result.capture,
    });
  }
  function loadFile(file) {
    if (!file) return;
    return run("正在读取高斯文件…", async (signal) => {
      if (file.size > maxFileBytes) throw Error("单个高斯文件最大为 96 MB。");
      const next = readAsset(await file.arrayBuffer(), file.name);
      signal.throwIfAborted();
      install(next, file.name.replace(/\.[^.]+$/, ""), "文件导入");
    });
  }
  function dropPhoto(event) {
    event.preventDefault();
    setDragging(false);
    if (busy && busy !== loadingSample) return;
    const files = event.dataTransfer.files;
    if (files.length !== 1 || !/^image\/(jpeg|png|webp)$/.test(files[0].type)) {
      setError("请拖入一张 JPG、PNG 或 WebP 家具照片。");
      return;
    }
    fromPhoto(files[0]);
  }
  function fromPhoto(file) {
    if (!file) return;
    setMode("single");
    return run("正在生成三维模型…", async (signal) => {
      const progressId = crypto.randomUUID();
      setPhotoProgressId(progressId);
      const result = await reconstructPhoto(file, signal, progressId);
      await installGenerated(
        result,
        file.name
          .replace(/\.[^.]+$/, "")
          .trim()
          .slice(0, 80) || "单图家具",
        "单图生成 · TripoSR",
        signal,
      );
      setNotice("已自动保存到历史记录。");
    });
  }
  function fromCapture(files) {
    if (!files.length) return;
    if (files.length === 1 && files[0].type.startsWith("image/"))
      return fromPhoto(files[0]);
    return run("正在读取环拍素材…", async (signal) => {
      const result = await reconstructCapture(
        files,
        { clockwise, elevation },
        signal,
        (status) => {
          if (!signal.aborted) setBusy(status);
        },
      );
      await installGenerated(result, "环拍家具", result.source, signal);
      setNotice(`已根据 ${result.views} 个视角生成并自动保存。`);
    });
  }
  function snapshot() {
    return { asset, source, savedItem, capture, name, settings, heightCm };
  }
  function switchVersion() {
    if (!otherVersion || busy) return;
    setOtherVersion(snapshot());
    setAsset(otherVersion.asset);
    setName(otherVersion.name);
    setSource(otherVersion.source);
    setCapture(otherVersion.capture);
    setSavedItem(otherVersion.savedItem);
    setSettings(otherVersion.settings);
    setHeightCm(otherVersion.heightCm);
    setShowingNew(!showingNew);
    setNotice("");
    setError("");
  }
  function refine() {
    if (!capture || busy || !validHeight) return;
    return run("正在请 AI 分析环拍重建指标…", async (signal) => {
      const plan = await api("/diy/gaussian/refinement", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(reviewEvidence(asset, capture, feedback.trim())),
        signal,
        timeoutMs: 120000,
      });
      signal.throwIfAborted();
      const result = await reconstructCapture(
        null,
        capture.options,
        signal,
        (status) => {
          if (!signal.aborted) setBusy(status);
        },
        capture,
        plan.strategy,
      );
      signal.throwIfAborted();
      const next = readAsset(result.buffer, "refined.splat");
      const label =
        name
          .replace(/ · 优化版$/, "")
          .trim()
          .slice(0, 73) || "环拍家具";
      const nextName = label + " · 优化版";
      const origin = "AI 优化 · " + result.source;
      if (!showingNew) setOtherVersion(snapshot());
      setAsset(next);
      setName(nextName);
      setSource(origin);
      setCapture(result.capture);
      setSavedItem(null);
      setShowingNew(true);
      await remember(signal, {
        asset: next,
        name: nextName,
        source: origin,
        settings,
        capture: result.capture,
      });
      setNotice(plan.model + " · " + plan.reason);
    });
  }
  const changeFile = (event, read) => {
    const files = Array.from(event.target.files);
    event.target.value = "";
    read(files);
  };
  async function remember(signal, result) {
    setPhotoProgressId(null);
    setBusy("正在保存到历史记录…");
    try {
      await persist(signal, result);
    } catch {
      signal.throwIfAborted();
      throw Error(
        "模型已生成，自动保存失败。请检查浏览器存储空间后重试保存，或先导出 SPLAT。",
      );
    }
  }
  async function persist(signal, result = snapshot()) {
    const item = await saveAsset(
      {
        id: result.savedItem?.id || crypto.randomUUID(),
        name: result.name.trim(),
        settings: result.settings,
        source: result.source,
        count: result.asset.count,
        updated: Date.now(),
      },
      result.asset.buffer,
      result.capture,
    );
    signal.throwIfAborted();
    setSavedItem(item);
    return item;
  }
  function save() {
    if (!canSave) return;
    return run("正在保存作品…", async (signal) => {
      await persist(signal);
      setNotice("已保存到此浏览器的历史记录。");
    });
  }
  async function restore(item, signal) {
    const record = await getFile(item.id);
    if (!record) throw Error("作品文件已被移除。");
    const value = readAsset(record.buffer ?? record, "saved.splat");
    signal.throwIfAborted();
    install(
      value,
      item.name,
      item.source,
      item,
      item.settings,
      record.capture || null,
    );
    if (record.capture)
      setMode(record.capture.kind === "single" ? "single" : "capture");
    else if (item.source === sample.source) setMode("single");
    else if (item.source === "环拍重建示例") setMode("capture");
  }
  function open(item) {
    if (
      item.id &&
      item.id === savedItem?.id &&
      item.updated === savedItem.updated
    ) {
      setHistoryOpen(false);
      return;
    }
    return run("正在打开作品…", async (signal) => {
      if (item.id) await restore(item, signal);
      else {
        await loadSample(signal);
        setMode("single");
      }
      setHistoryOpen(false);
      workbench.current?.scrollIntoView({ block: "nearest" });
    });
  }
  function discard(item) {
    return run("正在删除作品…", async (signal) => {
      await removeAsset(item.id);
      signal.throwIfAborted();
      if (savedItem?.id === item.id) setSavedItem(null);
      if (otherVersion?.savedItem?.id === item.id)
        setOtherVersion({ ...otherVersion, savedItem: null });
      setNotice("已从历史记录移除。");
    });
  }
  function download() {
    if (!canSave) return;
    try {
      const buffer = exportAsset(asset, settings),
        url = URL.createObjectURL(
          new Blob([buffer], { type: "application/octet-stream" }),
        );
      const link = document.createElement("a");
      link.href = url;
      link.download =
        (name.trim().replace(/[\\/:*?"<>|]/g, "_") || "家具") + ".splat";
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 30000);
      setNotice("已导出包含当前尺寸和朝向的 SPLAT 文件。");
    } catch {
      setError("导出未完成，请重试。");
    }
  }
  function placeInLibrary() {
    if (!canSave) return;
    return run("正在生成可摆放的家具网格…", async (signal) => {
      const { placementMesh } = await import("./placementMesh.js");
      signal.throwIfAborted();
      const mesh = await placementMesh(asset, settings, capture?.faces);
      signal.throwIfAborted();
      const item = await persist(signal);
      const form = new FormData();
      form.append(
        "file",
        new Blob([mesh], { type: "model/gltf-binary" }),
        item.name + ".glb",
      );
      const saved = await api("/library/import", {
        method: "POST",
        body: form,
        signal,
      });
      signal.throwIfAborted();
      onLibrary(saved.name);
    });
  }
  return (
    <section className="gs-studio" aria-label="高斯溅射 DIY 页面">
      <header className="gs-heading">
        <h1>高斯溅射 DIY</h1>
        <div className="gs-actions">
          <button
            type="button"
            aria-haspopup="dialog"
            onClick={() => setHistoryOpen(true)}
          >
            <History size={16} />
            历史记录
          </button>
          <button
            type="button"
            disabled={!!busy}
            onClick={() => upload.current.click()}
            title="支持 SPLAT 和 3DGS PLY，最多 100 万个高斯、96 MB"
          >
            <FolderOpen size={16} />
            导入模型
          </button>
        </div>
        <input
          type="file"
          aria-label="导入高斯文件"
          accept=".splat,.ply"
          ref={upload}
          hidden
          onChange={(e) => changeFile(e, (files) => loadFile(files[0]))}
        />
      </header>
      <div className="gs-layout">
        <div className="gs-workbench" ref={workbench}>
          {asset ? (
            <GaussianPreview
              asset={asset}
              settings={settings}
              snapshotRef={snapshotRef}
              frontView={single || source === sample.source}
            />
          ) : (
            <div className="gs-stage gs-empty">
              <Scan size={36} />
              <span>{busy || "选择素材开始预览"}</span>
            </div>
          )}
          <div className="gs-caption">
            <Box size={20} aria-hidden="true" />
            <div>
              <strong title={name}>{name || "家具预览"}</strong>
              <small>
                {asset
                  ? `${source} · ${asset.count.toLocaleString()} 个高斯点`
                  : ""}
              </small>
            </div>
            <ImageCompare
              title={single ? "原图与模型对照" : "环拍照片与重建对照"}
              sources={capture?.photos}
              sourceLabel={single ? "家具原图" : "环拍参考照片"}
              result={() => snapshotRef.current?.()}
              resultLabel="当前高斯重建视角"
            />
          </div>
        </div>
        <div className="gs-panel">
          <div className="gs-source">
            <div className="gs-inputs" role="group" aria-label="高斯素材来源">
              <button
                type="button"
                aria-pressed={mode === "single"}
                onClick={() => setMode("single")}
              >
                <ImagePlus size={16} />
                单图生成
              </button>
              <button
                type="button"
                aria-pressed={mode === "capture"}
                onClick={() => setMode("capture")}
              >
                <Camera size={16} />
                环拍重建
              </button>
            </div>
            {mode === "single" ? (
              <>
                {!photoProgressId && (
                  <>
                    <button
                      className="gs-upload"
                      type="button"
                      aria-label="上传一张照片并生成"
                      disabled={!!busy && busy !== loadingSample}
                      data-dragging={dragging}
                      onClick={() => photo.current.click()}
                      onDragOver={(event) => {
                        event.preventDefault();
                        if (!event.currentTarget.disabled) setDragging(true);
                      }}
                      onDragLeave={() => setDragging(false)}
                      onDrop={dropPhoto}
                    >
                      <CloudUpload size={26} />
                      <strong>
                        {dragging ? "松开即可生成" : "上传一张照片并生成"}
                      </strong>
                      <span>JPG、PNG、WebP · 最大 20 MB</span>
                    </button>
                    <p>
                      从斜前方拍全家具，背景尽量简洁。AI 会补全被遮挡的部分。
                    </p>
                  </>
                )}
                <input
                  type="file"
                  aria-label="单张家具照片"
                  accept="image/jpeg,image/png,image/webp"
                  ref={photo}
                  hidden
                  onChange={(e) =>
                    changeFile(e, (files) => fromPhoto(files[0]))
                  }
                />
              </>
            ) : (
              <>
                <p>
                  匀速绕家具拍一圈，保持高度和距离。上传一段视频或按文件名排序的
                  8–48 张照片。
                </p>
                <div className="gs-capture-fields">
                  <label>
                    环拍方向
                    <select
                      aria-label="从上方看的相机运动方向"
                      value={
                        clockwise == null ? "auto" : clockwise ? "cw" : "ccw"
                      }
                      onChange={(e) =>
                        setClockwise(
                          e.target.value === "auto"
                            ? null
                            : e.target.value === "cw",
                        )
                      }
                    >
                      <option value="auto">自动识别</option>
                      <option value="cw">顺时针环绕</option>
                      <option value="ccw">逆时针环绕</option>
                    </select>
                  </label>
                  <label>
                    拍摄俯角
                    <select
                      value={elevation ?? "auto"}
                      onChange={(e) =>
                        setElevation(
                          e.target.value === "auto"
                            ? null
                            : Number(e.target.value),
                        )
                      }
                    >
                      <option value="auto">自动估计</option>
                      {[0, 10, 20, 30].map((v) => (
                        <option key={v} value={v}>
                          {v}°{v === 0 ? "（平视）" : ""}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>
                <button
                  className="primary-button"
                  type="button"
                  disabled={!!busy}
                  onClick={() => photos.current.click()}
                >
                  <Upload size={17} />
                  选择照片或视频
                </button>
                <input
                  ref={photos}
                  hidden
                  type="file"
                  multiple
                  accept="image/jpeg,image/png,image/webp,video/mp4,video/webm,video/quicktime"
                  aria-label="环拍照片或视频"
                  onChange={(e) => changeFile(e, fromCapture)}
                />
              </>
            )}
            {photoProgressId ? (
              <PhotoProgress
                key={photoProgressId}
                id={photoProgressId}
                onCancel={() => active.current?.abort()}
              />
            ) : (
              busy && (
                <div className="gs-feedback" role="status">
                  {busy}{" "}
                  {/环拍|视角|重建/.test(busy) && (
                    <button
                      type="button"
                      onClick={() => active.current?.abort()}
                    >
                      取消
                    </button>
                  )}
                </div>
              )
            )}
            {error && (
              <p role="alert" className="gs-error">
                {error}
              </p>
            )}
          </div>
          {capture && !single && (
            <section className="gs-refine" aria-label="优化环拍作品">
              <input
                aria-label="希望优化哪里（选填）"
                placeholder="希望优化哪里？（选填）"
                maxLength={400}
                value={feedback}
                disabled={!!busy}
                onChange={(e) => setFeedback(e.target.value)}
              />
              <button
                type="button"
                disabled={!!busy || !validHeight}
                onClick={refine}
              >
                AI 再优化
              </button>
              {otherVersion && (
                <button type="button" disabled={!!busy} onClick={switchVersion}>
                  {showingNew ? "对比原版" : "查看优化版"}
                </button>
              )}
              <p>
                AI
                根据重建指标和反馈选择策略，环拍原图留在本机。可直接保存当前版本。
              </p>
            </section>
          )}
          <div className="gs-save">
            <label>
              作品名称
              <input
                value={name}
                maxLength={80}
                disabled={!asset || !!busy}
                onChange={(e) => setName(e.target.value)}
              />
            </label>
            <div className="gs-size">
              <label>
                摆放高度
                <span>
                  <input
                    type="number"
                    inputMode="decimal"
                    aria-label="摆放高度（厘米）"
                    aria-invalid={!validHeight}
                    min="1"
                    max="2000"
                    step="any"
                    value={heightCm}
                    disabled={!asset || !!busy}
                    onFocus={(e) => e.target.select()}
                    onChange={(e) => {
                      const value = e.target.value;
                      setHeightCm(value);
                      if (validCentimeters(value))
                        setSettings((s) => ({
                          ...s,
                          height: Number(value) / 100,
                        }));
                    }}
                  />
                  厘米
                  <Pencil size={13} aria-hidden="true" />
                </span>
              </label>
              {!validHeight && (
                <small className="gs-error" role="alert">
                  请输入 1 至 2000 厘米。
                </small>
              )}
              {validHeight && (Number(heightCm) < 2 || Number(heightCm) > 300) && (
                <p className="gs-notice" role="status">
                  放入户型时高度会调整到 2–300 厘米范围内，导出 SPLAT 时保留输入高度。
                </p>
              )}
            </div>
            <div className="gs-outputs">
              <button type="button" disabled={!canSave} onClick={save}>
                <Save size={15} />
                {savedItem ? "保存修改" : "保存作品"}
              </button>
              <button type="button" disabled={!canSave} onClick={download}>
                <Download size={15} />
                导出 SPLAT
              </button>
            </div>
            <button
              className="gs-library primary-button"
              type="button"
              disabled={!canSave}
              onClick={placeInLibrary}
            >
              <Library size={16} />
              保存并加入家具素材库
            </button>
            {notice && (
              <p className="gs-notice" role="status">
                {notice}
              </p>
            )}
          </div>
        </div>
      </div>
      {historyOpen && (
        <GaussianHistory
          sample={sample}
          currentId={savedItem?.id}
          busy={busy}
          error={error}
          onOpen={open}
          onRemove={discard}
          onClose={() => setHistoryOpen(false)}
        />
      )}
    </section>
  );
}
