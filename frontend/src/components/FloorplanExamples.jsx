import { useTranslation } from "react-i18next";
import { Check, X } from "lucide-react";
import "./floorplanExamples.css";

export default function FloorplanExamples() {
  const { t } = useTranslation();
  const examples = [
    ["clear", t("create.clearPlan"), t("create.clearHint"), true],
    ["blurred", t("create.blurred"), t("create.blurredHint"), false],
    ["cropped", t("create.cropped"), t("create.croppedHint"), false],
    ["landscape", t("create.landscape"), t("create.landscapeHint"), false],
  ];

  return (
    <section className="floorplan-examples" aria-label={t("create.examples")}>
      <header>
        <strong>{t("create.whatWorks")}</strong>
        <span>{t("create.comparison")}</span>
      </header>
      <div className="floorplan-example-grid">
        {examples.map(([id, title, note, good]) => (
          <figure key={id} className={`floorplan-example ${id}`}>
            <div className="floorplan-example-image" aria-hidden="true">
              {id === "landscape" ? (
                <svg viewBox="0 0 160 104">
                  <rect width="160" height="104" fill="#e6edf0" />
                  <circle cx="119" cy="28" r="11" fill="#e5c88d" />
                  <path d="M0 95 48 35 100 104H0Z" fill="#8aa79b" />
                  <path d="M45 104 112 49 160 91V104Z" fill="#b0c3b2" />
                </svg>
              ) : (
                <img src="/sample-floorplan.png" alt="" loading="lazy" />
              )}
              <span className={good ? "good" : "bad"}>
                {good ? <Check size={12} /> : <X size={12} />}
              </span>
            </div>
            <figcaption>
              <strong>{title}</strong>
              <small>{note}</small>
            </figcaption>
          </figure>
        ))}
      </div>
      <p>{t("create.exampleHint")}</p>
    </section>
  );
}
