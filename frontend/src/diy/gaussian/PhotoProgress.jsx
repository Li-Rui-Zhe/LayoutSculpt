import { useEffect, useState } from "react";

// A single CPU inference can take minutes and exposes no internal percentage.
// Advance by measured milestones, with a moving segment for the active step.
const stages = {
  pending: [1, "正在提交照片"],
  prepare: [1, "正在读取照片"],
  segment: [2, "正在分离家具和背景"],
  load: [2, "正在加载三维模型"],
  shape: [3, "正在重建家具形状"],
  coarse: [4, "正在提取表面"],
  detail: [4, "正在细化表面"],
  mesh: [4, "正在生成网格"],
  color: [5, "正在还原颜色"],
  finish: [5, "正在整理模型"],
};

export default function PhotoProgress({ id, onCancel }) {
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
  const [step, label] = stages[stage];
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
        <span>已用 {time}</span>
      </div>
      <div
        className="gs-progress-track"
        role="progressbar"
        aria-label="单图生成进度"
        aria-valuemin={1}
        aria-valuemax={5}
        aria-valuenow={step}
        aria-valuetext={`第 ${step} 步，共 5 步，${label}`}
      >
        {[1, 2, 3, 4, 5].map((n) => (
          <span key={n} data-active={n === step} data-done={n < step} />
        ))}
      </div>
      <div className="gs-progress-row">
        <span>
          {offline
            ? "正在重新获取进度…"
            : `第 ${step}/5 步 · 本机计算可能需几分钟`}
        </span>
        <button type="button" onClick={onCancel}>
          取消
        </button>
      </div>
    </div>
  );
}
