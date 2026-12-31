import { useTranslation } from "react-i18next";
import { useCallback, useEffect, useState } from "react";
import LoadingProgress from "../components/LoadingProgress.jsx";
import { previewProgress, previewStages } from "./previewProgress.js";
import "./sceneSyncStatus.css";
import {
  PROGRESS_HOLD_MS,
  PROGRESS_FADE_MS,
} from "../components/progressMotion.js";

export default function SceneSyncStatus({
  state,
  hidden,
  hasContent,
  fallback,
}) {
  const { t } = useTranslation();
  const { phase, revision } = state;
  const complete = hasContent || phase === "ready";
  // 保存版本的读取与后台重建是两条流程，不能用后台的生成百分比代表画布加载。
  const displayPhase = fallback ? "loading" : phase;
  const [visible, setVisible] = useState(false);
  const [settled, setSettled] = useState(false);
  const finish = useCallback(() => setSettled(true), []);
  useEffect(() => {
    if (hidden || phase === "error") {
      setVisible(false);
      setSettled(false);
      return;
    }
    if (complete) {
      if (!visible || !settled) return;
      const timer = setTimeout(
        () => setVisible(false),
        PROGRESS_HOLD_MS + PROGRESS_FADE_MS,
      );
      return () => clearTimeout(timer);
    }
    setSettled(false);
    const timer = setTimeout(() => setVisible(true), 350);
    return () => clearTimeout(timer);
  }, [complete, hidden, phase === "error", visible, settled]);
  if (!visible || hidden || phase === "error") return null;
  return (
    <div
      className="scene-sync-status"
      data-completing={complete}
      data-settled={settled}
      style={{
        "--finish-delay": `${PROGRESS_HOLD_MS}ms`,
        "--fade-duration": `${PROGRESS_FADE_MS}ms`,
      }}
    >
      <LoadingProgress
        compact
        label={
          complete
            ? fallback
              ? t("structure.savedVersionLoaded")
              : t("structure.value3DModelReady")
            : fallback
              ? t("structure.loadingSavedVersion")
              : previewStages[displayPhase] || t("structure.syncing")
        }
        progress={previewProgress(displayPhase)}
        estimateKey={`${revision}:${displayPhase}`}
        operationKey={revision}
        estimateFrom={
          { pending: 4, building: 12, downloading: 80, loading: 91 }[
            displayPhase
          ] ?? 4
        }
        estimateTo={
          { pending: 10, building: 76, downloading: 88, loading: 98 }[
            displayPhase
          ] ?? 94
        }
        complete={complete}
        onComplete={finish}
        steps={
          fallback
            ? [t("structure.readSavedVersion"), t("structure.loadScene")]
            : [
                t("structure.generateModel"),
                t("structure.receiveModel"),
                t("structure.loadScene"),
              ]
        }
        step={
          fallback
            ? 1
            : displayPhase === "loading" || displayPhase === "ready"
              ? 2
              : phase === "downloading"
                ? 1
                : 0
        }
        detail={
          complete
            ? fallback
              ? t("structure.viewTheSpaceWhileChangesSync")
              : t("structure.spaceReadyForEditing")
            : t("structure.preparing3DCanvas")
        }
      />
    </div>
  );
}
