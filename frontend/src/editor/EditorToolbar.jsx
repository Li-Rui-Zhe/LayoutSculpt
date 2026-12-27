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
  return (
    <div className="edit-toolbar">
      <nav className="editor-page-nav" aria-label="人工设计页面">
        <div>
          {[
            ["plan", "平面设计", SquareDashed],
            ["scene", "三维设计", Box],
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
              {view === "plan" ? "平面" : "三维"}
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
          .map(([id, Icon, label]) => (
            <button
              key={id}
              className={tool === id ? "active" : ""}
              aria-pressed={tool === id}
              aria-label={label}
              disabled={busy}
              onClick={() => changeTool(id)}
            >
              <Icon size={16} aria-hidden="true" />
              {id === "rooms" ? (
                <span>
                  地板<span className="space-detail"> / 空间</span>
                </span>
              ) : (
                label
              )}
            </button>
          ))}
      </div>
      <div className="edit-history">
        {!isScene && (
          <button
            type="button"
            className="secondary-button plan-compare-toggle"
            aria-label="原图左右对照"
            aria-pressed={compareSource}
            onClick={() => {
              setSourceLoadFailed(false);
              setCompareSource(!compareSource);
            }}
          >
            <Columns2 size={15} aria-hidden="true" />
            原图<span>左右</span>对照
          </button>
        )}
        <button
          type="button"
          className="secondary-button"
          aria-pressed={focusCanvas}
          aria-label={focusCanvas ? "打开工具与属性" : "专注画布"}
          title={focusCanvas ? "打开工具与属性" : "专注画布"}
          onClick={() => setFocusCanvas(!focusCanvas)}
        >
          <Focus size={15} />
          {focusCanvas && (
            <span>
              工具<span className="focus-detail">与属性</span>
            </span>
          )}
        </button>
        <button
          title="撤销设计（⌘ / Ctrl + Z）"
          aria-label="撤销设计"
          onClick={() => applyHistory(false)}
          disabled={busy || !draft.canUndo}
        >
          <Undo2 size={16} />
          <span className="history-label">撤销</span>
        </button>
        <button
          title="重做设计（⌘ / Ctrl + Shift + Z）"
          aria-label="重做设计"
          onClick={() => applyHistory(true)}
          disabled={busy || !draft.canRedo}
        >
          <Redo2 size={16} />
          <span className="history-label">重做</span>
        </button>
        <details className="editor-more">
          <summary>更多</summary>
          <div>
            {!reviewing && draft.dirty && (
              <button
                className="text-button"
                disabled={previewDisabled}
                onClick={returnToPreview}
                title="查看上一次生成的完整效果，当前修改仍保留在草稿中。"
              >
                查看上一版（保留草稿）
              </button>
            )}
            <button
              className="text-button"
              onClick={resetDesign}
              disabled={busy}
            >
              <RotateCcw size={13} />
              还原原方案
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
