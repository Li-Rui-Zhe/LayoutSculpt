import { useTranslation } from "react-i18next";
import { eventMessage } from "../i18n/jobEvents.js";
import { useState } from "react";
import { ArrowRight, TriangleAlert, X } from "lucide-react";
import "./layoutLensNotice.css";

export default function LayoutLensNotice({ events = [] }) {
  const event = events.findLast((item) => item.layoutlens);
  if (
    !event ||
    ["checking", "disabled", "inconclusive"].includes(event.layoutlens)
  )
    return null;

  return <Notice key={event.id} event={event} />;
}

function Notice({ event }) {
  const { t } = useTranslation();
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
    <aside className="lens-notice" aria-label={t("tasks.lens")}>
      <TriangleAlert size={18} aria-hidden="true" />
      <div>
        <div role="status">
          <strong>
            {event.layoutlens === "network"
              ? t("tasks.lensFailed")
              : t("tasks.lensInactive")}
          </strong>
          <p>
            {event.layoutlens === "network"
              ? t("tasks.lensNetwork")
              : eventMessage(event, t)}
          </p>
        </div>
        <a href="#ai">
          {t("tasks.openSettings")} <ArrowRight size={14} />
        </a>
      </div>
      <button type="button" aria-label={t("tasks.closeLens")} onClick={dismiss}>
        <X size={16} />
      </button>
    </aside>
  );
}
