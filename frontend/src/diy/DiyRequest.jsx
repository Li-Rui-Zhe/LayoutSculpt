import { InlineProgress } from "../components/LoadingProgress.jsx";
import { useId, useState } from "react";
import { Sparkles, ImagePlus } from "lucide-react";
import ModelFields from "../components/ModelFields.jsx";
import { useModels } from "../hooks/useModels.js";
import { api } from "../api.js";
import DiyReferenceImage from "./DiyReferenceImage.jsx";
import { promptExamples } from "./design.js";
import {
  labels,
  json,
  requestDescription,
  modificationInstructions,
} from "./diyRequests.js";

export function DiyRequest({
  promptInput,
  referenceVersion,
  asset,
  busy,
  requestExpanded,
  setRequestExpanded,
  design,
  part,
  designRef,
  generating,
  refresh,
  loadValue,
  inputValid,
  act,
  guard,
  request,
  setRequest,
}) {
  const {
    modifyScope = "all",
    preserveAiSize = true,
    prompt = "",
    referenceId = null,
  } = request;
  const change = (fields) =>
    setRequest((current) => ({ ...current, ...fields }));
  const formId = useId();
  const [referenceUploading, setReferenceUploading] = useState(false);
  const models = useModels({ requiresImage: !!referenceId });
  const selectedOnly = !!design && modifyScope === "selected";
  const targetPart = selectedOnly ? part : null;
  const targetUnavailable = selectedOnly && (!part || part.edit_locked);
  const instructions = modificationInstructions(
    targetPart,
    design && preserveAiSize,
  );
  const promptLimit = 3000 - instructions.length;
  const promptTooLong = prompt.trim().length > promptLimit;
  const generateDisabled =
    busy ||
    generating ||
    targetUnavailable ||
    promptTooLong ||
    referenceUploading ||
    !models.ready ||
    (!prompt.trim() && !referenceId);
  const generate = () => {
    if (generateDisabled || (design && !inputValid())) return;
    const current = designRef.current;
    act(async () => {
      const value = await api(
        "/diy/generate",
        json({
          prompt: prompt.trim() + instructions,
          model: models.model,
          reasoning_effort: models.effort || null,
          base: current,
          reference_id: referenceId,
          target_part_id: targetPart?.id ?? null,
          preserve_dimensions: !!design && preserveAiSize,
        }),
      );
      loadValue(value);
      await refresh();
    });
  };
  const changeGeneration = async (action) => {
    const value = await api(`/diy/assets/${asset.id}/${action}`, json({}));
    loadValue(value);
    await refresh();
  };
  return (
    <details
      className="diy-request-shell"
      open={requestExpanded}
      onToggle={(e) => setRequestExpanded(e.currentTarget.open)}
    >
      <summary>
        <Sparkles size={16} aria-hidden="true" />
        {generating
          ? labels[asset.status]
          : design
            ? "用 AI 修改当前家具"
            : "描述想做的家具"}
        <span aria-hidden="true">{requestExpanded ? "收起" : "展开"}</span>
      </summary>
      <div className="diy-request">
        {design && (
          <div className="diy-modify-scope">
            <label>
              修改范围
              <select
                aria-label="修改范围"
                value={modifyScope}
                disabled={busy || generating}
                onChange={(e) => change({ modifyScope: e.target.value })}
              >
                <option value="all">整件家具</option>
                <option value="selected" disabled={!part}>
                  {part ? `只改 · ${part.name}` : "请先选择部件"}
                </option>
              </select>
            </label>
            {targetUnavailable && (
              <p role="alert">请先解锁该部件，或选择其他部件。</p>
            )}
            <label>
              <input
                type="checkbox"
                checked={preserveAiSize}
                disabled={busy || generating}
                onChange={(e) => change({ preserveAiSize: e.target.checked })}
              />
              保持家具整体尺寸
            </label>
          </div>
        )}
        <textarea
          ref={promptInput}
          id={`${formId}-prompt`}
          aria-label={design ? "告诉 AI 还想怎么改" : "描述想设计的家具"}
          maxLength={3000}
          disabled={busy || generating}
          value={prompt}
          onChange={(e) => change({ prompt: e.target.value })}
          placeholder={
            design
              ? "想怎么改？例如，把原木色改成深胡桃木色"
              : "例如，1.2 米宽的原木玄关柜，双开门，底部留出放鞋空间"
          }
        />
        {promptTooLong && (
          <p role="alert">请将描述缩短至 {promptLimit} 字以内。</p>
        )}
        {!design && !generating && (
          <div className="diy-examples" aria-label="设计描述示例">
            {promptExamples.map((example) => (
              <button
                key={example.name}
                disabled={busy}
                onClick={() => change({ prompt: example.text })}
              >
                {example.name}
              </button>
            ))}
          </div>
        )}
        <details className="diy-reference-disclosure">
          <summary>
            <ImagePlus size={14} />
            添加参考图片 <small>可选</small>
          </summary>
          <DiyReferenceImage
            key={`${asset?.id || "new"}:${referenceVersion}`}
            value={referenceId}
            onChange={(referenceId) => change({ referenceId })}
            disabled={busy || generating}
            onBusyChange={setReferenceUploading}
          />
        </details>
        {design && asset?.request?.prompt && (
          <details className="diy-original-request">
            <summary>查看原始设计要求</summary>
            <p>{requestDescription(asset.request) || "参考图片"}</p>
          </details>
        )}
        <details className="diy-models">
          <summary aria-live="polite">
            {models.loading
              ? "正在读取 AI 模型…"
              : models.ready
                ? `${models.provider === "deepseek" ? "DeepSeek" : "Codex"} · ${models.selected.name || models.model}`
                : "模型不可用，展开检查或切换"}
          </summary>
          <ModelFields models={models} idPrefix={formId} purpose="diy" />
        </details>
        <div className="diy-generate-row">
          <button
            className="primary-button"
            disabled={generateDisabled}
            onClick={generate}
          >
            <InlineProgress
              active={generating}
              failed={asset?.status === "failed"}
              cancelled={asset?.status === "cancelled"}
              operationKey={asset?.id}
              fallback={<Sparkles size={15} />}
            />{" "}
            {generating
              ? labels[asset.status]
              : design
                ? "AI 生成修改版"
                : "AI 生成素材"}
          </button>
          {generating && (
            <button
              className="secondary-button"
              disabled={busy}
              onClick={() => act(() => changeGeneration("cancel"))}
            >
              取消生成
            </button>
          )}
        </div>
        {generating && (
          <p role="status">
            任务已保存，关闭此窗口仍会继续生成；重新打开素材库可查看进度。
          </p>
        )}
        {["failed", "cancelled"].includes(asset?.status) && (
          <div>
            <p role="alert">{asset.error} 修改描述后可重新生成。</p>
            <button
              disabled={busy}
              onClick={() => guard(() => act(() => changeGeneration("retry")))}
            >
              按原参数重新生成
            </button>
          </div>
        )}
      </div>
    </details>
  );
}
