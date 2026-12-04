import ImageCompare from "../../components/ImageCompare.jsx";
import { useEffect, useRef, useState } from "react";
import {
  Scan,
  Camera,
  FolderOpen,
  Download,
  Save,
  RotateCw,
} from "lucide-react";
import GaussianPreview from "./GaussianPreview.jsx";
import { exportAsset, maxFileBytes, readAsset } from "./asset.js";
import { reconstructCapture, reviewEvidence } from "./capture.js";
import { getFile, listAssets, removeAsset, saveAsset } from "./storage.js";
import { api } from "../../api.js";
import "./gaussian.css";

const sampleName = "松木斗柜示例";
const defaults = { height: 0.8, turn: 0, tilt: 0 };
export default function GaussianStudio({ onLibrary }) {
  const [asset, setAsset] = useState(null),
    [settings, setSettings] = useState(defaults);
  const [height, setHeight] = useState("0.8"),
    [name, setName] = useState(""),
    [id, setId] = useState(null);
  const [items, setItems] = useState([]),
    [shelfError, setShelfError] = useState("");
  const [mode, setMode] = useState("import"),
    [source, setSource] = useState("");
  const [busy, setBusy] = useState(""),
    [error, setError] = useState(""),
    [notice, setNotice] = useState("");
  const [clockwise, setClockwise] = useState(null),
    [elevation, setElevation] = useState(null);
  const [confirmDelete, setConfirmDelete] = useState(null);
  const [capture, setCapture] = useState(null);
  const [feedback, setFeedback] = useState("");
  const [otherVersion, setOtherVersion] = useState(null);
  const [showingNew, setShowingNew] = useState(false);
  const snapshotRef = useRef(null);
  const upload = useRef(null),
    photos = useRef(null),
    active = useRef(null);
  const validHeight = Number(height) >= 0.01 && Number(height) <= 20;
  const canSave = asset && name.trim() && validHeight && !busy;
  function install(
    next,
    label,
    origin,
    key = null,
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
    setId(key);
    setSettings(transform);
    setHeight(String(transform.height));
    setConfirmDelete(null);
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
      }
    }
  }
  function demo() {
    return run("正在读取松木斗柜…", async (signal) => {
      const r = await fetch("/gaussian/pine-chest.splat", { signal });
      if (!r.ok) throw Error("松木斗柜示例读取失败，请重试。");
      const value = readAsset(await r.arrayBuffer(), "pine-chest.splat");
      signal.throwIfAborted();
      install(value, sampleName, "内置示例");
    });
  }
  useEffect(() => {
    let live = true;
    listAssets()
      .then((all) => {
        if (live) setItems(all);
      })
      .catch(() => {
        if (live) setShelfError("无法读取此浏览器的作品，请检查本机存储权限。");
      });
    demo();
    return () => {
      live = false;
      active.current?.abort();
      active.current = null;
    };
  }, []);
  function loadFile(file) {
    if (!file) return;
    return run("正在读取高斯文件…", async (signal) => {
      if (file.size > maxFileBytes) throw Error("单个高斯文件最大为 96 MB。");
      const next = readAsset(await file.arrayBuffer(), file.name);
      signal.throwIfAborted();
      install(next, file.name.replace(/\.[^.]+$/, ""), "文件导入");
    });
  }
  function fromCapture(files) {
    if (!files.length) return;
    return run("正在读取环拍素材…", async (signal) => {
      const {
        buffer,
        views,
        source,
        capture: inputs,
      } = await reconstructCapture(
        files,
        { clockwise, elevation },
        signal,
        (status) => {
          if (!signal.aborted) setBusy(status);
        },
      );
      signal.throwIfAborted();
      install(
        readAsset(buffer, "capture.splat"),
        "环拍家具",
        source,
        null,
        { ...defaults },
        inputs,
      );
      setNotice(`已根据 ${views} 个视角生成，请按实物填写高度。`);
    });
  }
  function snapshot() {
    return { asset, source, id, capture, name };
  }
  function switchVersion() {
    if (!otherVersion || busy) return;
    setOtherVersion(snapshot());
    setAsset(otherVersion.asset);
    setName(otherVersion.name);
    setSource(otherVersion.source);
    setCapture(otherVersion.capture);
    setId(otherVersion.id);
    setShowingNew(!showingNew);
    setNotice("");
  }
  function refine() {
    if (!capture || busy) return;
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
      if (!showingNew) setOtherVersion(snapshot());
      setAsset(next);
      if (!showingNew)
        setName(name.replace(/ · 优化版$/, "").slice(0, 73) + " · 优化版");
      setSource("AI 优化 · " + result.source);
      setCapture(result.capture);
      setId(null);
      setShowingNew(true);
      setNotice(plan.model + " · " + plan.reason);
    });
  }
  const changeFile = (event, read) => {
    const files = Array.from(event.target.files);
    event.target.value = "";
    read(files);
  };
  async function persist(signal) {
    const item = {
      id: id || crypto.randomUUID(),
      name: name.trim(),
      settings,
      source,
      count: asset.count,
      updated: Date.now(),
    };
    await saveAsset(item, asset.buffer, capture);
    signal.throwIfAborted();
    setId(item.id);
    setItems((previous) => [item, ...previous.filter((v) => v.id !== item.id)]);
    setShelfError("");
    return item;
  }
  function save() {
    if (!canSave) return;
    return run("正在保存作品…", async (signal) => {
      await persist(signal);
      setNotice("已保存到此浏览器的「我的作品」。");
    });
  }
  function open(item) {
    return run("正在打开作品…", async (signal) => {
      const record = await getFile(item.id);
      if (!record) throw Error("作品文件已被移除。");
      const value = readAsset(record.buffer ?? record, "saved.splat");
      signal.throwIfAborted();
      install(
        value,
        item.name,
        item.source,
        item.id,
        item.settings,
        record.capture || null,
      );
    });
  }
  function discard(item) {
    return run("正在删除作品…", async (signal) => {
      await removeAsset(item.id);
      signal.throwIfAborted();
      setItems((previous) => previous.filter((v) => v.id !== item.id));
      setConfirmDelete(null);
      if (id === item.id) setId(null);
      setNotice("已从我的作品移除。");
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
      const mesh = await placementMesh(asset, settings);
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
      <header>
        <h1>高斯溅射 DIY</h1>
        <p>导入高斯家具，或用一圈环拍素材重建。</p>
      </header>
      <div className="gs-layout">
        <div className="gs-workbench">
          {asset ? (
            <GaussianPreview asset={asset} settings={settings} snapshotRef={snapshotRef} />
          ) : (
            <div className="gs-stage gs-empty">
              <Scan size={36} />
              <span>{busy || "选择素材开始预览"}</span>
            </div>
          )}
          <div className="gs-caption">
            <strong>{name || "家具预览"}</strong>
            <small>
              {asset
                ? `${source} · ${asset.count.toLocaleString()} 个高斯`
                : ""}
            </small>
          </div>
          <ImageCompare title="环拍照片与重建对照" sources={capture?.photos} sourceLabel="环拍参考照片"
            result={() => snapshotRef.current?.()} resultLabel="当前高斯重建视角" />
          <div className="gs-controls" role="group" aria-label="家具尺寸与朝向">
            <label>
              模型高度（米）
              <input
                type="number"
                min=".01"
                max="20"
                step=".01"
                value={height}
                disabled={!asset || !!busy}
                onChange={(e) => {
                  const v = e.target.value;
                  setHeight(v);
                  if (Number(v) >= 0.01 && Number(v) <= 20)
                    setSettings((s) => ({ ...s, height: Number(v) }));
                }}
              />
            </label>
            <button
              type="button"
              disabled={!asset || !!busy}
              onClick={() =>
                setSettings((s) => ({ ...s, tilt: (s.tilt + 1) % 4 }))
              }
            >
              <RotateCw size={15} />
              翻转 90°
            </button>
            <button
              type="button"
              disabled={!asset || !!busy}
              onClick={() =>
                setSettings((s) => ({ ...s, turn: (s.turn + 1) % 4 }))
              }
            >
              <RotateCw size={15} />
              水平转向 90°
            </button>
          </div>
          {!validHeight && (
            <small role="alert">高度范围为 0.01 至 20 米。</small>
          )}
        </div>
        <div className="gs-panel">
          <div className="gs-inputs" role="group" aria-label="高斯素材来源">
            <button
              type="button"
              aria-pressed={mode === "import"}
              onClick={() => setMode("import")}
            >
              <FolderOpen size={16} />
              导入文件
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
          {mode === "import" ? (
            <>
              <p>
                支持 .splat 和含高斯参数的 .ply，最多 100 万个高斯、96 MB。PLY
                使用基础色。
              </p>
              <button
                className="primary-button"
                type="button"
                disabled={!!busy}
                onClick={() => upload.current.click()}
              >
                选择高斯文件
              </button>
              <input
                type="file"
                aria-label="导入高斯文件"
                accept=".splat,.ply"
                ref={upload}
                hidden
                onChange={(e) => changeFile(e, (files) => loadFile(files[0]))}
              />
            </>
          ) : (
            <>
              <p>
                用纯色背景，从同一高度、距离匀速绕家具一圈。可选一段视频，或按文件名顺序排列的
                8–48 张照片。保持完整轮廓入镜。
              </p>
              <label>
                从上方看的相机运动方向
                <select
                  value={clockwise == null ? "auto" : clockwise ? "cw" : "ccw"}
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
                      e.target.value === "auto" ? null : Number(e.target.value),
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
              <button
                className="primary-button"
                type="button"
                disabled={!!busy}
                onClick={() => photos.current.click()}
              >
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
          {busy && (
            <div className="gs-feedback" role="status">
              {busy}{" "}
              {/环拍|视角|重建/.test(busy) && (
                <button type="button" onClick={() => active.current?.abort()}>
                  取消
                </button>
              )}
            </div>
          )}
          {error && (
            <p role="alert" className="gs-error">
              {error}
            </p>
          )}
          {capture && (
            <section className="gs-refine" aria-label="优化环拍作品">
              <input
                aria-label="希望优化哪里（选填）"
                placeholder="希望优化哪里？（选填）"
                maxLength={400}
                value={feedback}
                disabled={!!busy}
                onChange={(e) => setFeedback(e.target.value)}
              />
              <button type="button" disabled={!!busy} onClick={refine}>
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
            <div>
              <button type="button" disabled={!canSave} onClick={save}>
                <Save size={15} />
                保存作品
              </button>
              <button type="button" disabled={!canSave} onClick={download}>
                <Download size={15} />
                导出 SPLAT
              </button>
            </div>
            <button type="button" disabled={!canSave} onClick={placeInLibrary}>
              保存并加入家具素材库
            </button>
            <p>户型中使用可摆放的网格，高斯原件保存在「我的作品」。</p>
          </div>
          {notice && <p role="status">{notice}</p>}
          <section className="gs-shelf" aria-label="我的高斯作品">
            <h2>我的作品</h2>
            <p>保存在此浏览器。导出文件可换设备使用。</p>
            {shelfError && <p role="alert">{shelfError}</p>}
            {[...items]
              .sort((a, b) => b.updated - a.updated)
              .map((item) => (
                <div key={item.id}>
                  <button
                    type="button"
                    className="gs-item"
                    disabled={!!busy}
                    onClick={() => open(item)}
                  >
                    {item.name}
                  </button>
                  {confirmDelete === item.id ? (
                    <>
                      <button
                        type="button"
                        disabled={!!busy}
                        onClick={() => discard(item)}
                      >
                        确认移除
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmDelete(null)}
                      >
                        取消
                      </button>
                    </>
                  ) : (
                    <button
                      type="button"
                      disabled={!!busy}
                      aria-label={`移除 ${item.name}`}
                      onClick={() => setConfirmDelete(item.id)}
                    >
                      移除
                    </button>
                  )}
                </div>
              ))}
            <button
              type="button"
              className="gs-demo"
              disabled={!!busy}
              onClick={demo}
            >
              打开松木斗柜示例
            </button>
          </section>
        </div>
      </div>
    </section>
  );
}
