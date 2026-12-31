import { displayApiError } from "../apiErrors.js";
import { useTranslation } from "react-i18next";
import ProjectTargetSelect from "./ProjectTargetSelect.jsx";
import { useState } from "react";
import useLibraryPreview from "./useLibraryPreview.jsx";
import DiyPreview from "../diy/DiyPreview.jsx";
import catalog from "./lightingCatalog.json";
import { isOverheadLight } from "../viewer/fixtureLights.js";
import "./architecture.css";
import "./lighting.css";
import english from "./lights.en.json";
import { matchesTerms } from "../text.js";

function filterLights(query) {
  return catalog.filter((item) =>
    matchesTerms(query, [
      item.name,
      item.description,
      english[item.kind].name,
      english[item.kind].description,
    ]),
  );
}

export default function LightingLibrary({
  job,
  jobs = [],
  onSelectProject,
  onApply,
}) {
  const { t, i18n } = useTranslation();
  const labelFor = (item) =>
    i18n.language === "en" ? english[item.kind] : item;
  const [kind, setKind] = useState(catalog[0].kind);
  const { cards, inspector, showPreview, backButton } = useLibraryPreview();
  const [query, setQuery] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [readyUrl, setReadyUrl] = useState(null);
  const visible = filterLights(query);
  const selected = catalog.find((item) => item.kind === kind);
  const eligible = job && ["succeeded", "awaiting_review"].includes(job.status);
  const apply = async (view) => {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await onApply({ lightPreset: kind, view });
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="lighting-library">
      <div className="library-browser">
        <input
          className="lighting-search"
          type="search"
          aria-label={t("library.searchLights")}
          placeholder={t("library.lightHint")}
          value={query}
          onChange={(event) => {
            const next = event.target.value;
            setQuery(next);
            const matches = filterLights(next);
            if (matches.length && !matches.includes(selected)) {
              setKind(matches[0].kind);
              setError("");
              inspector.current?.scrollTo({ top: 0 });
            }
          }}
        />
        <div
          ref={cards}
          className="architecture-cards"
          aria-label={t("library.lightList")}
        >
          {visible.map((item) => (
            <button
              key={item.kind}
              className="architecture-card"
              aria-pressed={kind === item.kind}
              onClick={() => {
                setKind(item.kind);
                setError("");
                showPreview();
              }}
            >
              <img
                className="architecture-thumbnail"
                src={item.thumbnail_url}
                alt={t("library.lightModel", { name: labelFor(item).name })}
              />
              <strong>{labelFor(item).name}</strong>
              <small>
                {item.lumens} lm · {item.temperature} K
              </small>
            </button>
          ))}
        </div>
        {!visible.length && (
          <p className="library-empty">{t("library.noLights")}</p>
        )}
        <p className="library-note">{t("library.lightNote")}</p>
      </div>
      <aside
        ref={inspector}
        className="lighting-inspector"
        hidden={!visible.length}
      >
        {backButton}
        <h2>{labelFor(selected).name}</h2>
        <div
          className="lighting-model"
          data-ready={readyUrl === selected.model_url}
        >
          <DiyPreview
            key={kind}
            modelUrl={selected.model_url}
            onModelReady={setReadyUrl}
          />
        </div>
        <p>{labelFor(selected).description}</p>
        <p className="library-note">
          {isOverheadLight(kind)
            ? t("library.ceiling")
            : t("library.lightView")}
        </p>
        {!!onSelectProject && (
          <ProjectTargetSelect
            jobs={jobs}
            value={job?.id || ""}
            currentId={job?.id}
            caption={t("library.insert")}
            label={t("library.lightTarget")}
            allowReview
            onChange={onSelectProject}
          />
        )}
        <div className="architecture-entry-actions">
          {[
            ["plan", t("library.placePlan")],
            ["scene", t("library.placeScene")],
          ].map(([view, name]) => (
            <button
              key={view}
              className="primary-button"
              disabled={!eligible || !onApply || busy}
              onClick={() => apply(view)}
            >
              {name}
            </button>
          ))}
        </div>
        {!eligible && (
          <p className="library-note">{t("library.lightChoose")}</p>
        )}
        <p className="library-note">{t("library.lightPlace")}</p>
        {error && (
          <p role="alert" className="form-error">
            {displayApiError(error, t)}
          </p>
        )}
      </aside>
    </div>
  );
}
