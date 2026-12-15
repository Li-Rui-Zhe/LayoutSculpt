import { ComparisonButton } from "./InlineComparison.jsx";
import EnvironmentPicker from "./EnvironmentPicker.jsx";
import CutawayHint from "./CutawayHint.jsx";
import {
  Box,
  Download,
  Sparkles,
  Focus,
  PanelsTopLeft,
  Undo2,
  Redo2,
  Plus,
  Minus,
  Maximize,
} from "lucide-react";

export function CanvasActions({
  job,
  comparePlan,
  setComparePlan,
  loading,
  modelError,
  zoom,
  view,
  setNotice,
  setCaptureRequested,
  viewer,
  host,
  settings,
  reset,
  selectInteriorView,
  studio,
}) {
  const { state, update, undo, redo, canUndo, canRedo } = studio;
  return (
    <div className="canvas-actionbar">
      <div className="canvas-controls">
        <div>
          <button
            aria-pressed={view === "perspective"}
            className={view === "perspective" ? "active" : ""}
            onClick={() => reset()}
          >
            <Box size={14} />
            三维
          </button>
          <button
            aria-pressed={view === "top"}
            className={view === "top" ? "active" : ""}
            onClick={() => reset(true)}
          >
            <PanelsTopLeft size={15} aria-hidden="true" />
            俯视
          </button>
        </div>
        <IconButton
          label="居中并适配户型"
          icon={Focus}
          onClick={() => reset(view === "top")}
        />
        <span />
        <IconButton
          label="缩小"
          icon={Minus}
          onClick={() => viewer.current?.zoom(1 / 1.12)}
        />
        <span className="zoom-value">{zoom}%</span>
        <IconButton
          label="放大"
          icon={Plus}
          onClick={() => viewer.current?.zoom(1.12)}
        />
      </div>
      <div
        className="wall-display-options"
        role="group"
        aria-label="墙体显示方式"
      >
        <div className="wall-display-switch">
          {[
            [true, "剖切展示", "查看室内布局与家具"],
            [false, "完整墙体", "查看完整墙高与门窗"],
          ].map(([cutaway, label, title]) => (
            <button
              key={label}
              type="button"
              aria-pressed={settings.cutaway === cutaway}
              title={title}
              className={settings.cutaway === cutaway ? "active" : ""}
              disabled={loading || !!modelError}
              onClick={() => {
                if (settings.cutaway !== cutaway)
                  update({ settings: { ...settings, cutaway } });
              }}
            >
              {label}
            </button>
          ))}
        </div>
        {settings.cutaway && <CutawayHint />}
      </div>
      {job?.source_url && (
        <ComparisonButton
          label="原图与三维对照"
          active={comparePlan}
          onClick={() => setComparePlan(!comparePlan)}
        />
      )}
      <div className="canvas-toolbar">
        <EnvironmentPicker
          value={state.preset}
          onChange={(preset) => update({ preset })}
        />
        <span />
        <IconButton
          label="撤销"
          icon={Undo2}
          onClick={undo}
          disabled={!canUndo}
        />
        <IconButton
          label="重做"
          icon={Redo2}
          onClick={redo}
          disabled={!canRedo}
        />
        <span />
        <IconButton
          label="导出当前效果图"
          icon={Download}
          onClick={() => setCaptureRequested(true)}
          disabled={loading || !!modelError}
        />
        <button
          type="button"
          className="icon-button interior-capture-entry"
          title="用当前视角作为效果图底图"
          aria-label="用当前视角生成效果图"
          onClick={selectInteriorView}
          disabled={loading || !!modelError}
        >
          <Sparkles size={16} aria-hidden="true" />
          <span>
            取景<span className="capture-detail">出图</span>
          </span>
        </button>
        <IconButton
          label="全屏工作区"
          icon={Maximize}
          onClick={async () => {
            try {
              if (document.fullscreenElement) await document.exitFullscreen();
              else await host.current.requestFullscreen();
            } catch {
              setNotice("当前浏览器不支持全屏");
            }
          }}
        />
      </div>
    </div>
  );
}
function IconButton({ label, icon: Icon, onClick, disabled = false }) {
  return (
    <button
      type="button"
      className="icon-button"
      title={label}
      aria-label={label}
      onClick={onClick}
      disabled={disabled}
    >
      <Icon size={17} aria-hidden="true" />
    </button>
  );
}
