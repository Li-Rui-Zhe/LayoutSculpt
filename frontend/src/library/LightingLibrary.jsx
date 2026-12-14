import ProjectTargetSelect from "./ProjectTargetSelect.jsx";
import { useState } from "react";
import useLibraryPreview from "./useLibraryPreview.jsx";
import DiyPreview from "../diy/DiyPreview.jsx";
import catalog from "./lightingCatalog.json";
import { isOverheadLight } from "../viewer/fixtureLights.js";
import "./architecture.css";
import "./lighting.css";

function filterLights(query) {
  const term = query.trim();
  return catalog.filter((item) =>
    `${item.name} ${item.description}`.includes(term),
  );
}

export default function LightingLibrary({
  job,
  jobs = [],
  onSelectProject,
  onApply,
}) {
  const [kind, setKind] = useState(catalog[0].kind);
  const { cards, inspector, showPreview, backButton } = useLibraryPreview();
  const [query, setQuery] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [readyUrl, setReadyUrl] = useState(null);
  const visible = filterLights(query);
  const selected = catalog.find((item) => item.kind === kind);
  const eligible = job && ["succeeded", "awaiting_review"].includes(job.status);
  const apply = async (view) => {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await onApply({ lightPreset: kind, view });
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="lighting-library">
      <div className="library-browser">
        <input
          className="lighting-search"
          type="search"
          aria-label="搜索灯具"
          placeholder="搜索落地灯、台灯、吊灯…"
          value={query}
          onChange={(event) => {
            const next = event.target.value;
            setQuery(next);
            const matches = filterLights(next);
            if (matches.length && !matches.includes(selected)) {
              setKind(matches[0].kind);
              setError("");
              inspector.current?.scrollTo({ top: 0 });
            }
          }}
        />
        <div ref={cards} className="architecture-cards" aria-label="灯具素材列表">
          {visible.map((item) => (
            <button
              key={item.kind}
              className="architecture-card"
              aria-pressed={kind === item.kind}
              onClick={() => {
                setKind(item.kind);
                setError("");
                showPreview();
              }}
            >
              <img
                className="architecture-thumbnail"
                src={item.thumbnail_url}
                alt={`${item.name}模型`}
              />
              <strong>{item.name}</strong>
              <small>{item.lumens} lm · 3000 K</small>
            </button>
          ))}
        </div>
        {!visible.length && <p className="library-empty">没有匹配的灯具，请换个关键词。</p>}
        <p className="library-note">
          这六款灯具与人工设计、保存生成共用模型，可调整位置、高度、亮度、色温和开关。
        </p>
      </div>
      <aside ref={inspector} className="lighting-inspector" hidden={!visible.length}>
        {backButton}
        <h2>{selected.name}</h2>
        <div
          className="lighting-model"
          data-ready={readyUrl === selected.model_url}
        >
          <DiyPreview
            key={kind}
            modelUrl={selected.model_url}
            onModelReady={setReadyUrl}
          />
        </div>
        <p>{selected.description}</p>
        <p className="library-note">
          {isOverheadLight(kind)
            ? "在三维设计的「灯具」面板勾选「显示顶部灯具」，即可查看全屋顶部灯具外形。隐藏外形时仍保留夜间照明。"
            : "设计时显示真实灯具。生成后切换夜晚，可查看照明效果。"}
        </p>
        {!!onSelectProject && (
          <ProjectTargetSelect
            jobs={jobs}
            value={job?.id || ""}
            currentId={job?.id}
            caption="放入方案"
            label="灯具目标方案"
            allowReview
            onChange={onSelectProject}
          />
        )}
        <div className="architecture-entry-actions">
          {[
            ["plan", "在平面中放置"],
            ["scene", "在三维中放置"],
          ].map(([view, name]) => (
            <button
              key={view}
              className="primary-button"
              disabled={!eligible || !onApply || busy}
              onClick={() => apply(view)}
            >
              {name}
            </button>
          ))}
        </div>
        {!eligible && (
          <p className="library-note">
            选择已识别或已完成的方案后即可添加，示例仅供浏览。
          </p>
        )}
        <p className="library-note">
          进入设计页后点击落点放置，添加后可拖动及精调；最多 12 盏灯。
        </p>
        {error && (
          <p role="alert" className="form-error">
            {error}
          </p>
        )}
      </aside>
    </div>
  );
}
