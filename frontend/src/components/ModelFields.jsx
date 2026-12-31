import { useTranslation } from "react-i18next";
import { displayApiError } from "../apiErrors.js";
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
  const { t } = useTranslation();
  return (
    <div className="field ai-source-field">
      <div className="field-heading">
        <label>{t("create.provider")}</label>
        <a className="ai-connection-link" href="#ai">
          {t("create.setup")}
          <ArrowUpRight size={12} />
        </a>
      </div>
      <div
        className="ai-source-switch"
        role="group"
        aria-label={t("create.providerLabel")}
      >
        <button
          type="button"
          aria-pressed={models.provider === "codex"}
          onClick={() => models.selectProvider("codex")}
        >
          <Monitor size={14} />
          {t("create.local")}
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
  const { t } = useTranslation();
  const id = `${idPrefix}-model`;
  return (
    <div className="field model-field">
      <div className="field-heading">
        <label htmlFor={id}>{t("create.generationModel")}</label>
        <button
          type="button"
          className="text-button"
          aria-label={t("connections.models")}
          title={t("connections.models")}
          onClick={() => models.refresh(true)}
          disabled={models.loading}
        >
          <InlineProgress
            active={models.loading}
            failed={!!models.error}
            operationKey={models.provider}
            fallback={<RotateCcw size={12} />}
          />
          {t("create.refresh")}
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
            {models.loading
              ? t("create.loadingModels")
              : t("create.chooseModel")}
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
              ? t("create.defaultModel")
              : ""}
            {item.available === false
              ? t("create.unavailable")
              : models.requiresImage !== false && item.supports_image === false
                ? t("create.noVision")
                : models.requiresImage !== false && item.supports_image !== true
                  ? t("create.unknownVision")
                  : ""}
            {item.source === "local_config" && item.available !== false
              ? t("create.localConfig")
              : ""}
          </option>
        ))}
      </select>
      {children}
    </div>
  );
}

function ModelFeedback({ models }) {
  const { t } = useTranslation();
  return (
    <>
      {models.error && <p className="field-error">{models.error}</p>}
      {!models.loading &&
        models.catalog &&
        models.requiresImage !== false &&
        !models.catalog.items.some((item) => selectableModel(item, true)) && (
          <p className="field-error">{t("create.noModels")}</p>
        )}
      {models.catalog?.notice && (
        <p className="field-note" role="status">
          {displayApiError(
            {
              code: models.catalog.notice_code,
              model: models.catalog.configured_model,
              message: models.catalog.notice,
            },
            t,
          )}
        </p>
      )}
    </>
  );
}

function EffortField({ models, idPrefix, purpose }) {
  const { t } = useTranslation();
  const id = `${idPrefix}-effort`;
  const note =
    models.requiresImage === false || purpose === "diy"
      ? t("create.designEffort")
      : t("create.planEffort");
  return (
    <div className="field effort-field">
      <label htmlFor={id}>{t("create.effort")}</label>
      <select
        id={id}
        aria-describedby={`${id}-note`}
        value={models.effort}
        disabled={!models.ready || !models.efforts.length}
        onChange={(e) => models.selectEffort(e.target.value)}
      >
        {!models.effort && (
          <option value="">
            {models.loading
              ? t("create.readingModels")
              : t("create.serviceDefault")}
          </option>
        )}
        {models.efforts.map((value) => (
          <option key={value} value={value}>
            {effortLabel(value)}
            {value === models.defaultEffort ? t("create.defaultEffort") : ""}
          </option>
        ))}
      </select>
      <small id={`${id}-note`} className="field-note">
        {models.ready && !models.efforts.length ? t("create.fixed") : note}
      </small>
    </div>
  );
}

export function GenerationModelFields({ models }) {
  const { t } = useTranslation();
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
            <span id="project-effort-label">{t("create.effort")}</span>
            {adjustable && <small>{t("create.effortHint")}</small>}
          </div>
          {adjustable ? (
            <div
              id="project-effort"
              role="radiogroup"
              aria-labelledby="project-effort-label"
              className="effort-options"
            >
              {options.map((value) => (
                <label key={value} title={value || t("create.serviceDefault")}>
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
              {models.loading
                ? t("create.readingModels")
                : effortLabel(models.effort)}
              {!models.loading && models.effort && (
                <small>{t("create.fixedEffort")}</small>
              )}
            </div>
          )}
        </div>
      </div>
      <ModelFeedback models={models} />
    </>
  );
}
