import ImageCompare from "./ImageCompare.jsx";
import { useEffect, useRef, useState } from "react";
import {
  ArrowRight,
  Camera,
  Download,
  ImagePlus,
  Images,
  PlugZap,
  Plus,
  Sparkles,
  X,
  RefreshCw,
} from "lucide-react";
import { api } from "../api.js";
import { downloadFile } from "../downloadFile.js";
import InteriorImageGallery from "./InteriorImageGallery.jsx";
import WorkspaceSidebar from "./WorkspaceSidebar.jsx";
import { elapsedLabel, pollInteriorHistory } from "./interiorImageState.js";
import {
  exteriorDescriptionLimit,
  interiorExteriors,
} from "../hooks/interiorDraft.js";
import roomIllustration from "./interior-viewfinder.svg";
import "./interiorImageWorkspace.css";

const suggestions = [
  [
    "午后自然光",
    "柔和的午后阳光从原有窗户斜照进来，木纹和亚麻保留细节，暗部有层次，像在家随手拍下的一张照片。",
  ],
  [
    "温暖夜晚",
    "窗外入夜，用房间已有的灯具营造暖光。桌面和布艺带一点柔和反光，灯下明亮，角落保留自然的暗部。",
  ],
  [
    "日常居住感",
    "布料有一点自然褶皱，木材保留细微纹理。可以在合适的台面放一件日常小物，空间看起来有人使用，整洁而随意。",
  ],
];

export default function InteriorImageWorkspace({
  active,
  reference,
  draft,
  offline,
  onChooseView,
  onConnections,
}) {
  const [history, setHistory] = useState({
    items: [],
    panoramaBusy: false,
    loading: true,
    error: "",
  });
  const [capability, setCapability] = useState(null);
  const [panel, setPanel] = useState("compose");
  const [comparison, setComparison] = useState("result");
  const [revision, setRevision] = useState(0);
  const [sending, setSending] = useState(false);
  const [action, setAction] = useState("");
  const [failure, setFailure] = useState("");
  const [now, setNow] = useState(Date.now());
  const heading = useRef(null),
    request = useRef(null),
    alive = useRef(true);
  const current = history.items.find((item) => item.id === draft.submissionId);
  const running = history.items.find((item) => item.status === "generating");
  const busy = sending || history.loading || history.panoramaBusy || !!running;
  const ready = capability?.available && !offline;
  const imageUrl = current?.image_url;
  const { prompt, exterior, exteriorDescription } = draft;
  const hasBrief =
    exterior === "custom"
      ? !!exteriorDescription.trim()
      : exterior !== "auto" || !!prompt.trim();

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      request.current?.abort();
    };
  }, []);
  useEffect(() => {
    if (active) heading.current?.focus({ preventScroll: true });
  }, [active]);
  useEffect(() => {
    if (reference) {
      setPanel("compose");
      setFailure("");
    }
  }, [reference]);
  useEffect(() => {
    if (!active) return;
    const onFocus = () => setRevision((value) => value + 1);
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [active]);
  useEffect(() => {
    if (!active) return;
    setHistory((previous) => ({ ...previous, loading: true }));
    const controller = new AbortController();
    const stop = pollInteriorHistory({
      load: () =>
        api("/interior-images", {
          signal: controller.signal,
          cache: "no-store",
        }),
      onData: (value) =>
        setHistory({
          ...value,
          panoramaBusy: value.items.some(
            (item) =>
              item.context?.framing === "panorama" &&
              ["queued", "generating"].includes(item.status),
          ),
          items: value.items.filter(
            (item) => item.context?.framing !== "panorama",
          ),
          loading: false,
          error: "",
        }),
      onError: (error, retrying) =>
        setHistory((previous) => ({
          ...previous,
          loading: false,
          error: `${error.status === 404 ? "服务版本较旧，请重启工作台加载新版接口。" : "暂时无法同步生成记录，已有图片和草稿仍保留。"}${retrying ? " 正在重新连接…" : " 请点击重新同步。"}`,
        })),
    });
    api("/interior-images/capability", { signal: controller.signal })
      .then((value) => {
        if (!controller.signal.aborted) setCapability(value);
      })
      .catch(() => {
        if (!controller.signal.aborted)
          setCapability({
            available: false,
            message:
              "未能检查生图环境，请重新同步；若刚更新代码，请重启工作台。",
          });
      });
    return () => {
      stop();
      controller.abort();
    };
  }, [active, revision]);
  useEffect(() => {
    if (!active || !running) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [active, running?.id]);

  async function perform(id, work) {
    if (action || request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setAction(id);
    setFailure("");
    try {
      await work(controller.signal);
    } catch (error) {
      if (alive.current) setFailure(error.message);
    } finally {
      request.current = null;
      if (alive.current) {
        setAction("");
        setRevision((v) => v + 1);
      }
    }
  }
  async function generate(event) {
    event.preventDefault();
    if (!ready || !reference || busy || request.current || !hasBrief) return;
    const sourceRef = reference;
    const controller = new AbortController();
    request.current = controller;
    setSending(true);
    setFailure("");
    try {
      const source = await fetch(reference.image, {
        signal: controller.signal,
      });
      if (!source.ok) throw Error("底图暂时无法读取，请重新取景后再试。");
      const form = new FormData();
      form.set("prompt", prompt.trim());
      form.set("view", await source.blob(), "view.jpg");
      form.set(
        "context",
        JSON.stringify({
          projectId: reference.projectId || "",
          title: reference.title || "",
          roomName: reference.roomName || "",
          framing: reference.framing,
          lighting: reference.lighting,
          exterior,
          exteriorDescription:
            exterior === "custom" ? exteriorDescription.trim() : undefined,
        }),
      );
      const record = await api("/interior-image", {
        method: "POST",
        body: form,
        signal: controller.signal,
      });
      if (!alive.current) return;
      draft.submitted(sourceRef, record.id);
      setHistory((previous) => ({
        ...previous,
        items: [
          record,
          ...previous.items.filter((item) => item.id !== record.id),
        ],
      }));
      setComparison("result");
    } catch (error) {
      if (alive.current) setFailure(error.message);
    } finally {
      request.current = null;
      if (alive.current) {
        setSending(false);
        setRevision((v) => v + 1);
      }
    }
  }
  function reuse(item) {
    draft.choose(
      {
        image: item.view_url,
        projectId: item.context?.projectId || "",
        title: item.context?.title || "历史取景",
        roomName: item.context?.roomName || "",
        framing: item.context?.framing,
        lighting: item.context?.lighting,
      },
      {
        prompt: item.prompt,
        exterior: item.context?.exterior || "auto",
        exteriorDescription: item.context?.exteriorDescription || "",
      },
    );
    setPanel("compose");
    setFailure("");
  }
  const cancel = (item) =>
    perform(item.id, (signal) =>
      api(`/interior-images/${item.id}/cancel`, { method: "POST", signal }),
    );
  const archive = (item) =>
    perform(item.id, (signal) =>
      api(`/interior-images/${item.id}/archive`, {
        method: "POST",
        signal,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ archived: !item.archived }),
      }),
    );
  const download = (item) =>
    perform(`download-${item.id}`, (signal) =>
      downloadFile(item.image_url, `造个家-效果图-${item.id.slice(0, 8)}.png`, {
        signal,
      }),
    );

  return (
    <section
      className="interior-image-page"
      aria-labelledby="effects-title"
      hidden={!active}
    >
      <header className="interior-image-heading">
        <div className="interior-image-title">
          <span className="interior-image-symbol">
            <ImagePlus size={23} />
          </span>
          <div>
            <h1 id="effects-title" ref={heading} tabIndex={-1}>
              效果图工作室
            </h1>
          </div>
        </div>
        <nav className="interior-image-nav" aria-label="效果图工作区视图">
          <button
            aria-current={panel === "compose" ? "page" : undefined}
            onClick={() => setPanel("compose")}
          >
            <Sparkles size={16} />
            创作
          </button>
          <button
            aria-current={panel === "gallery" ? "page" : undefined}
            onClick={() => {
              setPanel("gallery");
              setRevision((v) => v + 1);
            }}
          >
            <Images size={16} />
            我的效果图{" "}
            <span>
              {
                history.items.filter(
                  (v) => v.status === "ready" && !v.archived,
                ).length
              }
            </span>
          </button>
        </nav>
      </header>
      {(history.error || failure) && (
        <div className="interior-notice" role="alert">
          <span>{failure || history.error}</span>
          <button
            onClick={() => {
              setFailure("");
              setRevision((v) => v + 1);
            }}
          >
            <RefreshCw size={14} />
            重新同步
          </button>
        </div>
      )}
      {running && (
        <div className="interior-job">
          <span className="interior-job-icon" aria-hidden="true">
            <ImagePlus size={17} />
          </span>
          <div className="interior-job-copy" role="status">
            <strong>正在生成效果图</strong>
            <small>可以继续浏览，完成后自动保存在「我的效果图」。</small>
          </div>
          <div className="interior-job-actions">
            <span>{elapsedLabel(running.created_at, now)}</span>
            <button
              type="button"
              className="secondary-button"
              disabled={!!action}
              onClick={() => cancel(running)}
            >
              <X size={14} aria-hidden="true" />
              {action === running.id ? "正在取消…" : "取消生成"}
            </button>
          </div>
          <div
            className="interior-job-track"
            role="progressbar"
            aria-label="效果图生成进度"
          >
            <i />
          </div>
        </div>
      )}
      <div className="interior-image-content">
        {panel === "gallery" ? (
          <InteriorImageGallery
            {...history}
            onRetry={() => setRevision((v) => v + 1)}
            onCompose={() => setPanel("compose")}
            onReuse={reuse}
            onArchive={archive}
            onDownload={download}
            onCancel={cancel}
            action={action}
            sending={sending}
          />
        ) : (
          <div className="interior-stage">
            {reference && (
              <div className="interior-stage-heading">
                <div>
                  <span className="interior-image-eyebrow">
                    {imageUrl ? "空间效果" : "当前取景"}
                  </span>
                  <h2>
                    {reference.title || "室内视角"}
                    {reference.roomName ? ` · ${reference.roomName}` : ""}
                  </h2>
                </div>
                <button className="secondary-button" disabled={sending} onClick={onChooseView}>
                  <Camera size={14} /> 重新取景
                </button>
              </div>
            )}
            {reference ? (
              <>
                {imageUrl && (
                  <div
                    className="interior-compare-tabs"
                    role="group"
                    aria-label="图片对照方式"
                  >
                    {[
                      ["result", "效果图"],
                      ["source", "三维底图"],
                      ["compare", "并排对照"],
                    ].map(([key, label]) => (
                      <button
                        key={key}
                        aria-pressed={comparison === key}
                        onClick={() => setComparison(key)}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                )}
                <div
                  className={`interior-image-comparison${imageUrl && comparison === "compare" ? " has-result" : ""}`}
                >
                  {(!imageUrl || comparison !== "result") && (
                    <figure>
                      <img src={reference.image} alt="即将发送的三维视角截图" />
                      <figcaption>
                        三维底图 <span>已选定底图</span>
                      </figcaption>
                    </figure>
                  )}
                  {imageUrl && comparison !== "source" && (
                    <figure>
                      <img src={imageUrl} alt="AI 生成的室内效果图" />
                      <figcaption>
                        空间效果 <span>已保存到本机</span>
                      </figcaption>
                    </figure>
                  )}
                </div>
                <div className="interior-stage-actions">
                  <ImageCompare
                    title="放大对照"
                    sources={[current?.view_url]}
                    sourceLabel="生成时的三维底图"
                    result={imageUrl}
                    resultLabel="生成的效果图"
                  />
                  <p className="interior-stage-note">
                    效果图用于比较光线与氛围，尺寸和布局请以三维方案为准。
                  </p>
                  {imageUrl && (
                    <button
                      className="secondary-button"
                      disabled={!!action}
                      onClick={() => download(current)}
                    >
                      <Download size={15} />
                      {action ? "正在准备…" : "下载高清图片"}
                    </button>
                  )}
                </div>
              </>
            ) : (
              <div className="interior-image-empty">
                <img className="interior-room-sketch" src={roomIllustration} width="320" height="176" alt="" />
                <h3>选择一个室内视角</h3>
                <p>在三维预览中调整角度，点击「取景」带回底图。</p>
                <button
                  className="primary-button"
                  disabled={!draft.loaded}
                  onClick={onChooseView}
                >
                  去三维取景 <ArrowRight size={16} />
                </button>
                {capability && !ready && (
                  <button type="button" className="text-button" onClick={onConnections}>
                    <PlugZap size={14} /> 检查 AI 接入
                  </button>
                )}
              </div>
            )}
            <p className="interior-draft-status" role="status">
              {draft.status ||
                (draft.loaded ? "底图与描述仅保存在本机" : "正在恢复上次创作…")}
            </p>
          </div>
        )}
        {panel === "compose" && reference && (
          <WorkspaceSidebar label="效果图侧栏" className="effects-sidebar">
            <form
              className="interior-image-form"
              onSubmit={generate}
              aria-busy={sending}
            >
              <h2>出图设置</h2>
              <div className="interior-exterior">
                <label htmlFor="interior-exterior-select">窗外景色</label>
                <select
                  id="interior-exterior-select"
                  value={exterior}
                  disabled={sending}
                  onChange={(event) =>
                    draft.update({ exterior: event.target.value })
                  }
                >
                  {Object.entries(interiorExteriors).map(([value, label]) => (
                    <option key={value} value={value}>
                      {label}
                    </option>
                  ))}
                </select>
                {exterior === "custom" && (
                  <input
                    type="text"
                    aria-label="自定义窗外景色"
                    value={exteriorDescription}
                    placeholder="例如：远处是海湾和几艘帆船"
                    maxLength={exteriorDescriptionLimit}
                    onChange={(event) =>
                      draft.update({ exteriorDescription: event.target.value })
                    }
                    disabled={sending}
                    required
                  />
                )}
              </div>
              <label htmlFor="interior-image-prompt">
                你的想法{exterior !== "auto" ? "（可选）" : ""}
              </label>
              <textarea
                id="interior-image-prompt"
                value={prompt}
                onChange={(event) =>
                  draft.update({ prompt: event.target.value })
                }
                disabled={sending}
                placeholder="比如：保留现在的布置，阳光落在木地板上，沙发是温暖的亚麻质感。"
                maxLength={1200}
                rows={6}
                required={exterior === "auto"}
              />
              <small className="interior-image-length">
                {prompt.length} / 1200
              </small>
              <div className="interior-prompt-options" aria-label="描述灵感">
                {suggestions.map(([label, text]) => (
                  <button
                    key={label}
                    type="button"
                    disabled={sending}
                    onClick={() =>
                      draft.update({
                        prompt: prompt.trim()
                          ? `${prompt.trim()}\n${text}`.slice(0, 1200)
                          : text,
                      })
                    }
                  >
                    {label} <Plus size={13} aria-hidden="true" />
                  </button>
                ))}
              </div>
              {current?.error && (
                <div className="interior-form-error" role="alert">
                  {current.error}
                  <small>底图和描述仍在，调整后可以再次生成。</small>
                </div>
              )}
              {history.queue_pause && (
                <div className="interior-form-error" role="status">
                  全景队列已暂停。{history.queue_pause}
                  <button
                    type="button"
                    className="text-button"
                    disabled={!!action || sending}
                    onClick={() => perform("resume", (signal) =>
                      api("/interior-images/queue/resume", { method: "POST", signal }),
                    )}
                  >
                    继续生成排队的全景
                  </button>
                </div>
              )}
              <button
                type="submit"
                className="primary-button interior-generate"
                disabled={!ready || busy || !!action || !hasBrief}
              >
                <Sparkles size={17} />
                {sending
                  ? "正在提交…"
                  : history.queue_pause
                    ? "等待全景队列恢复"
                    : history.panoramaBusy
                      ? "全景生成中，请稍候"
                      : history.loading
                        ? "正在同步生成状态…"
                        : running
                          ? "正在生成，请稍候"
                          : current?.error
                            ? "用当前描述重新生成"
                            : imageUrl
                              ? "再生成一张"
                              : "生成效果图"}
              </button>
              <div className="interior-connection">
                <span
                  className={`interior-connection-dot${ready ? " available" : ""}`}
                />
                <strong>
                  {offline
                    ? "工作台暂未连接"
                    : capability?.available
                      ? "使用本机 Codex 生图"
                      : capability
                        ? "需要连接生图环境"
                        : "正在检查生图环境"}
                </strong>
                <p>
                  {offline
                    ? "连接恢复后重新同步，草稿会保留。"
                    : capability?.message}
                </p>
                {!ready && (
                  <button
                    type="button"
                    className="text-button"
                    onClick={onConnections}
                  >
                    <PlugZap size={14} />
                    检查 AI 接入
                  </button>
                )}
              </div>
              <details className="interior-privacy">
                <summary>生成与隐私说明</summary>
                <p>
                  确认生成后，仅将这张底图和创作设置发送给 OpenAI
                  ImageGen。不会改变户型原图或三维模型，也不会切换其他功能的默认
                  AI 来源。需要本机 Codex 已登录并拥有生图权限。
                </p>
              </details>
            </form>
          </WorkspaceSidebar>
        )}
      </div>
    </section>
  );
}
