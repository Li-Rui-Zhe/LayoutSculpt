import { displayApiError } from "../apiErrors.js";
import { useTranslation } from "react-i18next";
import { useRef, useState } from "react";
import Modal from "./Modal.jsx";
import ModelFields from "./ModelFields.jsx";
import { useModels } from "../hooks/useModels.js";

export default function RetryDialog({
  job,
  projects,
  onClose,
  reidentify = false,
}) {
  const { t } = useTranslation();
  const models = useModels({
    initialModel: job.options.model,
    initialEffort: job.options.reasoning_effort,
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const locked = useRef(false);
  const submit = async () => {
    if (locked.current || !models.ready) return;
    locked.current = true;
    setBusy(true);
    setError("");
    try {
      await projects.retry(job.id, {
        model: models.model,
        reasoning_effort: models.effort || null,
        ...(reidentify ? { reidentify: true } : {}),
      });
      onClose();
    } catch (e) {
      setError(e);
    } finally {
      locked.current = false;
      setBusy(false);
    }
  };
  return (
    <Modal
      title={
        reidentify
          ? t("renders.recognizeWithAnotherModel")
          : t("renders.regenerateWithAnotherModel")
      }
      onClose={() => !busy && onClose()}
      className="retry-dialog"
    >
      <p className="field-note">
        {reidentify
          ? t("renders.readTheSameSourceImageWith")
          : t("renders.useTheOriginalImageAndRequirements")}
      </p>
      <fieldset disabled={busy} className="retry-model-fields">
        <ModelFields models={models} idPrefix="retry" />
      </fieldset>
      {error && (
        <p className="field-error" role="alert">
          {displayApiError(error, t)}
        </p>
      )}
      <button
        type="button"
        className="primary-button full-width"
        disabled={busy || !models.ready}
        onClick={submit}
      >
        {busy
          ? t("renders.creatingVersion")
          : reidentify
            ? t("renders.recognizeWithSelectedModel")
            : t("renders.createVersionWithSelectedModel")}
      </button>
    </Modal>
  );
}
