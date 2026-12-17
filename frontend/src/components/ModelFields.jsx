import { InlineProgress } from "./LoadingProgress.jsx";
import { RotateCcw, Monitor, Cloud, ArrowUpRight } from "lucide-react";
import { effortLabel } from "../hooks/useModels.js";
import { selectableModel } from "../hooks/modelSelection.js";

export default function ModelFields({
  models,
  idPrefix = "project",
  purpose = "floorplan",
}) {
  return (
    <>
      <SourceField models={models} />
      <ModelField models={models} idPrefix={idPrefix}>
        <ModelFeedback models={models} />
      </ModelField>
      <EffortField models={models} idPrefix={idPrefix} purpose={purpose} />
    </>
  );
}

export function SourceField({ models }) {
  return (
    <div className="field ai-source-field">
      <div className="field-heading">
        <label>AI 来源</label>
        <a className="ai-connection-link" href="#ai">
          接入设置
          <ArrowUpRight size={12} />
        </a>
      </div>
      <div
        className="ai-source-switch"
        role="group"
        aria-label="生成任务的 AI 来源"
      >
        <button
          type="button"
          aria-pressed={models.provider === "codex"}
          onClick={() => models.selectProvider("codex")}
        >
          <Monitor size={14} />
          本机 Codex
        </button>
        <button
          type="button"
          aria-pressed={models.provider === "deepseek"}
          onClick={() => models.selectProvider("deepseek")}
        >
          <Cloud size={14} />
          DeepSeek API
        </button>
      </div>
    </div>
  );
}

function ModelField({ models, idPrefix = "project", children }) {
  const id = `${idPrefix}-model`;
  return (
    <div className="field model-field">
      <div className="field-heading">
        <label htmlFor={id}>生成模型</label>
        <button
          type="button"
          className="text-button"
          onClick={() => models.refresh(true)}
          disabled={models.loading}
        >
          <InlineProgress
            active={models.loading}
            failed={!!models.error}
            operationKey={models.provider}
            fallback={<RotateCcw size={12} />}
          />
          刷新模型
        </button>
      </div>
      <select
        id={id}
        value={models.model}
        title={models.selected?.name}
        onChange={(e) => models.select(e.target.value)}
        disabled={models.loading || !models.catalog}
      >
        {!models.selected && (
          <option value={models.model}>
            {models.loading ? "正在读取模型…" : "请选择可用模型"}
          </option>
        )}
        {models.catalog?.items.map((item) => (
          <option
            key={item.id}
            value={item.id}
            disabled={!selectableModel(item, models.requiresImage)}
          >
            {item.name}
            {item.id === models.catalog.default_model &&
            selectableModel(item, models.requiresImage)
              ? " · 默认"
              : ""}
            {item.available === false
              ? " · 当前不可选"
              : models.requiresImage !== false && item.supports_image === false
                ? " · 不支持识图"
                : models.requiresImage !== false && item.supports_image !== true
                  ? " · 识图能力待检测"
                  : ""}
            {item.source === "local_config" && item.available !== false
              ? " · 本地配置"
              : ""}
          </option>
        ))}
      </select>
      {children}
    </div>
  );
}

function ModelFeedback({ models }) {
  return (
    <>
      {models.error && <p className="field-error">{models.error}</p>}
      {!models.loading &&
        models.catalog &&
        models.requiresImage !== false &&
        !models.catalog.items.some((item) => selectableModel(item, true)) && (
          <p className="field-error">
            这个来源暂时没有支持识图的可用模型，请切换来源或在 AI
            接入中重新检测。
          </p>
        )}
      {models.catalog?.notice && (
        <p className="field-note" role="status">
          {models.catalog.notice}
        </p>
      )}
    </>
  );
}

function EffortField({ models, idPrefix, purpose }) {
  const id = `${idPrefix}-effort`;
  const note =
    models.requiresImage === false || purpose === "diy"
      ? "用于素材设计，强度越高通常耗时越长。"
      : "用于户型识别、复核和规划，强度越高通常耗时越长。";
  return (
    <div className="field effort-field">
      <label htmlFor={id}>推理强度</label>
      <select
        id={id}
        aria-describedby={`${id}-note`}
        value={models.effort}
        disabled={!models.ready || !models.efforts.length}
        onChange={(e) => models.selectEffort(e.target.value)}
      >
        {!models.effort && (
          <option value="">{models.loading ? "读取中…" : "服务默认"}</option>
        )}
        {models.efforts.map((value) => (
          <option key={value} value={value}>
            {effortLabel(value)}
            {value === models.defaultEffort ? "（默认）" : ""}
          </option>
        ))}
      </select>
      <small id={`${id}-note`} className="field-note">
        {models.ready && !models.efforts.length
          ? "当前模型未提供可选档位，沿用服务默认。"
          : note}
      </small>
    </div>
  );
}

export function GenerationModelFields({ models }) {
  const options =
    models.efforts.length && !models.defaultEffort
      ? ["", ...models.efforts]
      : models.efforts;
  const adjustable = options.length > 1;
  return (
    <>
      <div className="generation-ai">
        <ModelField models={models} />
        <div className="generation-effort">
          <div className="field-heading">
            <span id="project-effort-label">推理强度</span>
            {adjustable && <small>强度越高，通常耗时越长</small>}
          </div>
          {adjustable ? (
            <div
              id="project-effort"
              role="radiogroup"
              aria-labelledby="project-effort-label"
              className="effort-options"
            >
              {options.map((value) => (
                <label key={value} title={value || "服务默认"}>
                  <input
                    type="radio"
                    name="reasoning_effort"
                    value={value}
                    checked={models.effort === value}
                    disabled={!models.ready}
                    onChange={() => models.selectEffort(value)}
                  />
                  <span>{effortLabel(value)}</span>
                </label>
              ))}
            </div>
          ) : (
            <div id="project-effort" className="effort-fixed">
              {models.loading ? "读取中…" : effortLabel(models.effort)}
              {!models.loading && models.effort && <small>仅此档位</small>}
            </div>
          )}
        </div>
      </div>
      <ModelFeedback models={models} />
    </>
  );
}
