import { useTranslation } from "react-i18next";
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
  const { t } = useTranslation();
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
            {t("canvas.three")}
          </button>
          <button
            aria-pressed={view === "top"}
            className={view === "top" ? "active" : ""}
            onClick={() => reset(true)}
          >
            <PanelsTopLeft size={15} aria-hidden="true" />
            {t("canvas.top")}
          </button>
        </div>
        <IconButton
          label={t("canvas.fit")}
          icon={Focus}
          onClick={() => reset(view === "top")}
        />
        <span />
        <IconButton
          label={t("canvas.out")}
          icon={Minus}
          onClick={() => viewer.current?.zoom(1 / 1.12)}
        />
        <span className="zoom-value">{zoom}%</span>
        <IconButton
          label={t("canvas.in")}
          icon={Plus}
          onClick={() => viewer.current?.zoom(1.12)}
        />
      </div>
      <div
        className="wall-display-options"
        role="group"
        aria-label={t("canvas.wallMode")}
      >
        <div className="wall-display-switch">
          {[
            [true, t("canvas.cut"), t("canvas.cutHint")],
            [false, t("canvas.full"), t("canvas.fullHint")],
          ].map(([cutaway, label, title]) => (
            <button
              key={String(cutaway)}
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
          label={t("canvas.compare")}
          active={comparePlan}
          onClick={() => setComparePlan(!comparePlan)}
        >
          <span className="comparison-detail">{t("panels.compare")}</span>
          <span className="comparison-short">{t("editor.compare")}</span>
        </ComparisonButton>
      )}
      <div className="canvas-toolbar">
        <EnvironmentPicker
          value={state.preset}
          onChange={(preset) => update({ preset })}
        />
        <span />
        <IconButton
          action="undo"
          label={t("canvas.undo")}
          icon={Undo2}
          onClick={undo}
          disabled={!canUndo}
        />
        <IconButton
          action="redo"
          label={t("canvas.redo")}
          icon={Redo2}
          onClick={redo}
          disabled={!canRedo}
        />
        <span />
        <IconButton
          label={t("canvas.export")}
          icon={Download}
          onClick={() => setCaptureRequested(true)}
          disabled={loading || !!modelError}
        />
        <button
          type="button"
          className="icon-button interior-capture-entry"
          title={t("canvas.frame")}
          aria-label={t("canvas.generate")}
          onClick={selectInteriorView}
          disabled={loading || !!modelError}
        >
          <Sparkles size={16} aria-hidden="true" />
          <span>
            {t("canvas.capture")}
            <span className="capture-detail">{t("canvas.render")}</span>
          </span>
        </button>
        <IconButton
          label={t("canvas.fullscreen")}
          icon={Maximize}
          onClick={async () => {
            try {
              if (document.fullscreenElement) await document.exitFullscreen();
              else await host.current.requestFullscreen();
            } catch {
              setNotice({ localKey: "canvas.unsupported" });
            }
          }}
        />
      </div>
    </div>
  );
}
function IconButton({ action, label, icon: Icon, onClick, disabled = false }) {
  return (
    <button
      type="button"
      className="icon-button"
      data-action={action}
      title={label}
      aria-label={label}
      onClick={onClick}
      disabled={disabled}
    >
      <Icon size={17} aria-hidden="true" />
    </button>
  );
}
