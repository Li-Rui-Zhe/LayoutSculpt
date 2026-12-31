import { limitText } from "../text.js";
import { useTranslation } from "react-i18next";
import { Check, Save, Circle, AlertCircle, Eye } from "lucide-react";
import OperationStatus from "../components/OperationStatus.jsx";
import { editorSaveStatus } from "./saveStatus.js";

export default function EditorSaveBar({
  draft,
  reviewing,
  action,
  busy,
  name,
  onNameChange,
  save,
  onPreview,
  error,
  completion,
  proposalPreview = false,
}) {
  const { t } = useTranslation();
  const status = editorSaveStatus(draft, proposalPreview);
  const StatusIcon =
    status.kind === "saved"
      ? Check
      : status.kind === "warning"
        ? AlertCircle
        : Circle;
  return (
    <div className="edit-save-bar">
      <div>
        <OperationStatus
          active={busy && !completion.completed}
          onIdle={completion.onIdle}
          failed={!!error}
          successLabel={t("editor.designVersionSubmitted")}
          label={t("editor.submittingDesignVersion")}
          detail={t("editor.modelingWillContinueInTasksYour")}
        />
        <span role="status" data-save-state={status.kind}>
          <StatusIcon size={13} />
          {status.text}
        </span>
        {!action.disabled && !action.preview && (
          <small className="editor-next-step">{action.detail}</small>
        )}
      </div>
      {!reviewing && draft.dirty && (
        <details className="editor-version">
          <summary>{t("editor.versionSettings")}</summary>
          <label>
            {t("editor.versionName")}
            <input
              aria-label={t("editor.designVersionName")}
              value={name}
              disabled={busy}
              onChange={(e) => {
                onNameChange(limitText(e.target.value, 120));
              }}
            />
          </label>
        </details>
      )}
      <button
        className="primary-button"
        disabled={action.disabled}
        title={action.detail}
        onClick={action.preview ? onPreview : save}
      >
        {action.preview ? <Eye size={15} /> : <Save size={15} />}
        {action.label}
      </button>
    </div>
  );
}
