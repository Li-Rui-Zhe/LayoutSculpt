import { limitText, textLength } from "../text.js";
import { displayApiError } from "../apiErrors.js";
import { useTranslation } from "react-i18next";
import { InlineProgress } from "../components/LoadingProgress.jsx";
import { useId, useState } from "react";
import { Sparkles, ImagePlus } from "lucide-react";
import ModelFields from "../components/ModelFields.jsx";
import { useModels } from "../hooks/useModels.js";
import { api } from "../api.js";
import DiyReferenceImage from "./DiyReferenceImage.jsx";
import { promptExamples } from "./design.js";
import { labels, json } from "./diyRequests.js";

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
  const { t } = useTranslation();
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
  const promptLimit = 3000;
  const promptTooLong = textLength(prompt.trim()) > promptLimit;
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
          prompt: prompt.trim(),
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
            ? t("diy.editThisFurnitureWithAi")
            : t("diy.describeYourFurniture")}
        <span aria-hidden="true">
          {requestExpanded ? t("diy.collapse") : t("diy.expand")}
        </span>
      </summary>
      <div className="diy-request">
        {design && (
          <div className="diy-modify-scope">
            <label>
              {t("diy.editScope")}
              <select
                aria-label={t("diy.editScope")}
                value={modifyScope}
                disabled={busy || generating}
                onChange={(e) => change({ modifyScope: e.target.value })}
              >
                <option value="all">{t("diy.wholeItem")}</option>
                <option value="selected" disabled={!part}>
                  {part
                    ? t("diy.only", { part: part.name })
                    : t("diy.selectAPartFirst")}
                </option>
              </select>
            </label>
            {targetUnavailable && (
              <p role="alert">{t("diy.unlockThisPartOrSelectAnother")}</p>
            )}
            <label>
              <input
                type="checkbox"
                checked={preserveAiSize}
                disabled={busy || generating}
                onChange={(e) => change({ preserveAiSize: e.target.checked })}
              />
              {t("diy.keepOverallDimensions")}
            </label>
          </div>
        )}
        <textarea
          ref={promptInput}
          id={`${formId}-prompt`}
          aria-label={
            design
              ? t("diy.tellAiWhatElseToChange")
              : t("diy.describeTheFurnitureYouWant")
          }
          disabled={busy || generating}
          value={prompt}
          onChange={(e) =>
            change({ prompt: limitText(e.target.value, promptLimit) })
          }
          placeholder={
            design
              ? t("diy.whatWouldYouChangeForExample")
              : t("diy.forExampleA12M")
          }
        />
        {promptTooLong && (
          <p role="alert">
            {t("diy.shortenTheDescriptionTo")} {promptLimit}{" "}
            {t("diy.charactersOrFewer")}
          </p>
        )}
        {!design && !generating && (
          <div
            className="diy-examples"
            aria-label={t("diy.sampleDescriptions")}
          >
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
            {t("diy.addReference")} <small>{t("diy.optional")}</small>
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
            <summary>{t("diy.viewOriginalRequirements")}</summary>
            <p>{asset.request.prompt}</p>
          </details>
        )}
        <details className="diy-models">
          <summary aria-live="polite">
            {models.loading
              ? t("diy.loadingAiModels")
              : models.ready
                ? `${models.provider === "deepseek" ? "DeepSeek" : "Codex"} · ${models.selected.name || models.model}`
                : t("diy.modelUnavailableExpandToCheckOr")}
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
                ? t("diy.editWithAi")
                : t("diy.generateWithAi")}
          </button>
          {generating && (
            <button
              className="secondary-button"
              disabled={busy}
              onClick={() => act(() => changeGeneration("cancel"))}
            >
              {t("renders.cancelGeneration")}
            </button>
          )}
        </div>
        {generating && (
          <p role="status">{t("diy.taskSavedGenerationContinuesWhenYou")}</p>
        )}
        {["failed", "cancelled"].includes(asset?.status) && (
          <div>
            <p role="alert">
              {displayApiError(asset, t)}{" "}
              {t("diy.editTheDescriptionAndGenerateAgain")}
            </p>
            <button
              disabled={busy}
              onClick={() => guard(() => act(() => changeGeneration("retry")))}
            >
              {t("diy.regenerateWithOriginalSettings")}
            </button>
          </div>
        )}
      </div>
    </details>
  );
}
