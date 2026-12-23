import { useState } from "react";
import { ArrowRight, TriangleAlert, X } from "lucide-react";
import "./layoutLensNotice.css";

export default function LayoutLensNotice({ events = [] }) {
  const event = events.findLast(
    (item) =>
      item.layoutlens || item.message?.startsWith("LayoutLens 未生成有效分割"),
  );
  if (
    !event ||
    ["checking", "disabled", "inconclusive"].includes(event.layoutlens)
  )
    return null;

  return <Notice key={event.id} event={event} />;
}

function Notice({ event }) {
  const storageKey = `layoutlens-dismissed:${event.job_id}`;
  const [dismissed, setDismissed] = useState(() => {
    try {
      return sessionStorage.getItem(storageKey) === String(event.id);
    } catch {
      return false;
    }
  });
  if (dismissed) return null;
  function dismiss() {
    setDismissed(true);
    try {
      sessionStorage.setItem(storageKey, String(event.id));
    } catch {}
  }

  return (
    <aside className="lens-notice" aria-label="LayoutLens 提醒">
      <TriangleAlert size={18} aria-hidden="true" />
      <div>
        <div role="status">
          <strong>
            {event.layoutlens === "network"
              ? "LayoutLens 下载失败"
              : "本次未启用 LayoutLens"}
          </strong>
          <p>
            {event.layoutlens === "network"
              ? "可能是网络或代理连接异常。本次由 AI 继续识别，下次精细识别时会自动重试。"
              : event.message}
          </p>
        </div>
        <a href="#ai">
          前往 AI 接入 <ArrowRight size={14} />
        </a>
      </div>
      <button type="button" aria-label="关闭 LayoutLens 提醒" onClick={dismiss}>
        <X size={16} />
      </button>
    </aside>
  );
}
