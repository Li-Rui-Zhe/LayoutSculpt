import { useTranslation } from "react-i18next";
import Modal from "./Modal.jsx";

export default function ImprovementDialog({
  busy,
  setImproving,
  improvement,
  setImprovement,
  actionError,
  action,
}) {
  const { t } = useTranslation();
  return (
    <Modal
      title={t("workspace.improve")}
      onClose={() => !busy && setImproving(false)}
      className="improvement-dialog"
    >
      <fieldset disabled={busy} className="improvement-options">
        <legend>{t("workspace.choose")}</legend>
        {[
          [
            "restructure",
            t("workspace.structure"),
            t("workspace.structureHint"),
          ],
          ["refine", t("workspace.furniture"), t("workspace.furnitureHint")],
          ["rebuild", t("tasks.update"), t("workspace.updateHint")],
        ].map(([value, label, description]) => (
          <label key={value}>
            <input
              type="radio"
              name="improvement"
              checked={improvement === value}
              onChange={() => setImprovement(value)}
            />
            <span>
              <b>{label}</b>
              <small>{description}</small>
            </span>
          </label>
        ))}
      </fieldset>
      {actionError && (
        <p role="alert" className="field-error">
          {actionError}
        </p>
      )}
      <button
        className="primary-button full-width"
        disabled={busy}
        onClick={() => action(improvement)}
      >
        {busy ? t("workspace.creating") : t("workspace.newVersion")}
      </button>
    </Modal>
  );
}
