import { useTranslation } from "react-i18next";
import { useEffect, useState } from "react";

// A single CPU inference can take minutes and exposes no internal percentage.
// Advance by measured milestones, with a moving segment for the active step.
const stages = {
  pending: [1, "gaussian.submittingPhoto"],
  prepare: [1, "gaussian.readingPhoto"],
  segment: [2, "gaussian.separatingFurnitureFromBackground"],
  load: [2, "gaussian.loading3DModel"],
  shape: [3, "gaussian.reconstructingShape"],
  coarse: [4, "gaussian.extractingSurface"],
  detail: [4, "gaussian.refiningSurface"],
  mesh: [4, "gaussian.generatingMesh"],
  color: [5, "gaussian.restoringColors"],
  finish: [5, "gaussian.finalizingModel"],
};

export default function PhotoProgress({ id, onCancel }) {
  const { t } = useTranslation();
  const [progress, setProgress] = useState({ stage: "pending" });
  const [seconds, setSeconds] = useState(0);
  const [offline, setOffline] = useState(false);
  useEffect(() => {
    const started = performance.now();
    const clock = setInterval(() => {
      setSeconds(Math.floor((performance.now() - started) / 1000));
    }, 1000);
    const controller = new AbortController();
    const { signal } = controller;
    let timer;
    async function poll() {
      try {
        const response = await fetch(
          `/api/diy/gaussian/single/progress/${id}`,
          {
            cache: "no-store",
            signal: AbortSignal.any([signal, AbortSignal.timeout(5000)]),
          },
        );
        if (!response.ok) throw Error();
        const data = await response.json();
        if (signal.aborted) return;
        if (data.stage !== "pending" && Object.hasOwn(stages, data.stage)) {
          setProgress(data);
          setOffline(false);
        }
      } catch {
        // The original POST still delivers the model if a status check fails.
        if (!signal.aborted) setOffline(true);
      }
      if (!signal.aborted) timer = setTimeout(poll, 800);
    }
    timer = setTimeout(poll, 300);
    return () => {
      controller.abort();
      clearTimeout(timer);
      clearInterval(clock);
    };
  }, [id]);

  const { stage, completed, total } = progress;
  const [step, labelKey] = stages[stage];
  const label = t(labelKey);
  const detail =
    stage === "detail" && total > 0
      ? Math.floor((completed / total) * 100)
      : null;
  const time = [Math.floor(seconds / 60), seconds % 60]
    .map((n) => String(n).padStart(2, "0"))
    .join(":");
  return (
    <div className="gs-photo-progress">
      <div className="gs-progress-row">
        <strong role="status">
          {label}
          {detail !== null && ` ${detail}%`}
        </strong>
        <span>
          {t("gaussian.elapsed")} {time}
        </span>
      </div>
      <div
        className="gs-progress-track"
        role="progressbar"
        aria-label={t("gaussian.singlePhotoProgress")}
        aria-valuemin={1}
        aria-valuemax={5}
        aria-valuenow={step}
        aria-valuetext={t("gaussian.stepOf5", { step, label })}
      >
        {[1, 2, 3, 4, 5].map((n) => (
          <span key={n} data-active={n === step} data-done={n < step} />
        ))}
      </div>
      <div className="gs-progress-row">
        <span>
          {offline
            ? t("gaussian.reconnectingToProgress")
            : t("gaussian.step5LocalProcessingMayTake", { step })}
        </span>
        <button type="button" onClick={onCancel}>
          {t("gaussian.cancel")}
        </button>
      </div>
    </div>
  );
}
