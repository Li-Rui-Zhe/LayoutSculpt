import { useTranslation } from "react-i18next";
import {
  SquareDashed,
  Undo2,
  Redo2,
  RotateCcw,
  Focus,
  ArrowLeft,
  Columns2,
  Box,
} from "lucide-react";
import { tools } from "./editorObjects.js";

export function EditorToolbar({
  designMode,
  focusCanvas,
  setFocusCanvas,
  compareSource,
  setCompareSource,
  setSourceLoadFailed,
  editorView,
  setEditorView,
  isScene,
  reviewing,
  draft,
  tool,
  busy,
  applyHistory,
  save,
  returnAction,
  returnToPreview,
  changeTool,
  resetDesign,
  previewDisabled,
}) {
  const { t } = useTranslation();
  return (
    <div className="edit-toolbar">
      <nav className="editor-page-nav" aria-label={t("editor.designEditor")}>
        <div>
          {[
            ["plan", t("editor.planEditor"), SquareDashed],
            ["scene", t("editor.value3DEditor"), Box],
          ].map(([view, label, Icon]) => (
            <button
              key={view}
              aria-label={label}
              title={label}
              aria-current={editorView === view ? "page" : undefined}
              disabled={busy}
              onClick={() => setEditorView(view)}
            >
              <Icon size={14} />
              {view === "plan" ? t("editor.plan") : t("editor.value3D")}
            </button>
          ))}
        </div>
      </nav>
      <div className="edit-tool-tabs" hidden={!!designMode}>
        {tools
          .filter(([id]) =>
            designMode
              ? ["walls", "rooms"].includes(id)
              : !reviewing || !["furniture", "lights"].includes(id),
          )
          .map(([id, Icon, labelKey]) => (
            <button
              key={id}
              className={tool === id ? "active" : ""}
              aria-pressed={tool === id}
              aria-label={t(labelKey)}
              disabled={busy}
              onClick={() => changeTool(id)}
            >
              <Icon size={16} aria-hidden="true" />
              {id === "rooms" ? (
                <span>
                  {t("diy.floor")}
                  <span className="space-detail"> {t("editor.space")}</span>
                </span>
              ) : (
                t(labelKey)
              )}
            </button>
          ))}
      </div>
      <div className="edit-history">
        {!isScene && (
          <button
            type="button"
            className="secondary-button plan-compare-toggle"
            aria-label={t("editor.compareWithOriginalSideBySide")}
            aria-pressed={compareSource}
            onClick={() => {
              setSourceLoadFailed(false);
              setCompareSource(!compareSource);
            }}
          >
            <Columns2 size={15} aria-hidden="true" />
            {t("editor.original")}
            <span>{t("editor.sideBySide")}</span>
            {t("editor.compare")}
          </button>
        )}
        <button
          type="button"
          className="secondary-button"
          aria-pressed={focusCanvas}
          aria-label={
            focusCanvas
              ? t("editor.openToolsAndProperties")
              : t("editor.focusCanvas")
          }
          title={
            focusCanvas
              ? t("editor.openToolsAndProperties")
              : t("editor.focusCanvas")
          }
          onClick={() => setFocusCanvas(!focusCanvas)}
        >
          <Focus size={15} />
          {focusCanvas && (
            <span>
              {t("editor.tools")}
              <span className="focus-detail"> {t("editor.andProperties")}</span>
            </span>
          )}
        </button>
        <button
          title={t("editor.undoDesignEditCtrlZ")}
          aria-label={t("editor.undoDesignEdit")}
          onClick={() => applyHistory(false)}
          disabled={busy || !draft.canUndo}
        >
          <Undo2 size={16} />
          <span className="history-label">{t("editor.undo")}</span>
        </button>
        <button
          title={t("editor.redoDesignEditCtrlShiftZ")}
          aria-label={t("editor.redoDesignEdit")}
          onClick={() => applyHistory(true)}
          disabled={busy || !draft.canRedo}
        >
          <Redo2 size={16} />
          <span className="history-label">{t("surfaces.redo")}</span>
        </button>
        <details className="editor-more">
          <summary>{t("editor.more")}</summary>
          <div>
            {!reviewing && draft.dirty && (
              <button
                className="text-button"
                disabled={previewDisabled}
                onClick={returnToPreview}
                title={t("editor.viewTheLastFullResultCurrent")}
              >
                {t("editor.previousVersionKeepDraft")}
              </button>
            )}
            <button
              className="text-button"
              onClick={resetDesign}
              disabled={busy}
            >
              <RotateCcw size={13} />
              {t("editor.restoreOriginalDesign")}
            </button>
          </div>
        </details>
        <button
          className="secondary-button editor-return"
          onClick={returnAction.preview ? returnToPreview : save}
          disabled={returnAction.disabled}
          title={returnAction.detail}
          aria-label={returnAction.label}
        >
          <ArrowLeft size={14} />
          {returnAction.label}
        </button>
      </div>
    </div>
  );
}
