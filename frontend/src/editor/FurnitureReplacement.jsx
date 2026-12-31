import { displayApiError } from "../apiErrors.js";
import { furnitureName } from "../library/furnitureName.js";
import { roomUse } from "../roomUse.js";
import { useTranslation } from "react-i18next";
import { useEffect, useRef, useState } from "react";
import { ArrowLeftRight, X } from "lucide-react";
import { api } from "../api.js";
import DiyPreview from "../diy/DiyPreview.jsx";
import OperationStatus from "../components/OperationStatus.jsx";
import { useLibraryPreferences } from "../hooks/useLibraryPreferences.js";
import {
  replacementCandidates,
  replaceFurniture,
} from "../library/replacement.js";
import { furnitureLabel, facetLabel } from "../library/catalogLabels.js";
import { catalogFacets, matchesCatalog } from "../library/catalogFilters.js";
import "./furnitureReplacement.css";

function ReplacementDialog({ document, index, onCommit, onClose }) {
  const { t, i18n } = useTranslation();
  const dialog = useRef(null);
  const current = document.furniture.items[index];
  const prefs = useLibraryPreferences();
  const [items, setItems] = useState([]),
    [selected, setSelected] = useState(null);
  const [style, setStyle] = useState("all"),
    [error, setError] = useState("");
  const [loading, setLoading] = useState(true),
    [preparing, setPreparing] = useState(false);
  const [template, setTemplate] = useState(null),
    [loadedUrl, setLoadedUrl] = useState(null);
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    const element = dialog.current;
    element.showModal();
    return () => element.close();
  }, []);
  useEffect(() => {
    const abort = new AbortController();
    setLoading(true);
    setError("");
    api("/library/assets", { signal: abort.signal })
      .then((v) => setItems(v.items))
      .catch((e) => {
        if (!abort.signal.aborted) setError(e);
      })
      .finally(() => {
        if (!abort.signal.aborted) setLoading(false);
      });
    return () => abort.abort();
  }, [revision]);
  useEffect(() => {
    setTemplate(null);
    setLoadedUrl(null);
    if (!selected) {
      setPreparing(false);
      return;
    }
    const abort = new AbortController();
    setPreparing(true);
    setError("");
    api("/library/placement", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: selected.id }),
      signal: abort.signal,
    })
      .then((value) => {
        if (!abort.signal.aborted) setTemplate(value);
      })
      .catch((e) => {
        if (!abort.signal.aborted) setError(e);
      })
      .finally(() => {
        if (!abort.signal.aborted) setPreparing(false);
      });
    return () => abort.abort();
  }, [selected?.id, revision]);
  const room = document.layout.rooms.find((room) => room.id === current.room_id);
  const available = replacementCandidates(
    items,
    current,
    prefs.value.archived,
    room && { ...room, kind: roomUse(document.layout, room) },
  );
  const { styles } = catalogFacets(available, "all");
  const candidates = available.filter((item) => matchesCatalog(item, { style }));
  let next = null,
    fitError = "";
  if (template) {
    try {
      next = replaceFurniture(document, index, template);
    } catch (e) {
      fitError = e.message;
    }
  }
  return (
    <dialog
      className="furniture-replacement"
      ref={dialog}
      onCancel={onClose}
      aria-label={t("replacement.title")}
    >
      <header>
        <div>
          <h2>{t("replacement.change")}</h2>
          <p>
            {t("replacement.keep", {
              name: furnitureName(current) || t("replacement.current"),
            })}
          </p>
        </div>
        <button
          type="button"
          aria-label={t("replacement.close")}
          onClick={onClose}
        >
          <X size={18} />
        </button>
      </header>
      <div className="replacement-body">
        <section
          className="replacement-options"
          aria-label={t("replacement.options")}
        >
          <label>
            {t("replacement.style")}
            <select
              aria-label={t("replacement.filter")}
              value={style}
              onChange={(e) => {
                setStyle(e.target.value);
                setSelected(null);
              }}
            >
              <option value="all">{t("library.allStyles")}</option>
              {styles.map((id) => (
                <option key={id} value={id}>
                  {facetLabel(id, i18n.language)}
                </option>
              ))}
            </select>
          </label>
          <OperationStatus
            active={loading}
            failed={!!error}
            successLabel={t("replacement.loaded")}
            background={items.length > 0}
            label={
              items.length
                ? t("replacement.refreshing")
                : t("replacement.loading")
            }
          />
          {!loading && !candidates.length && <p>{t("replacement.empty")}</p>}
          <div className="replacement-cards">
            {candidates.map((candidate) => (
              <button
                key={candidate.id}
                type="button"
                aria-pressed={selected?.id === candidate.id}
                onClick={() => setSelected(candidate)}
              >
                {candidate.thumbnail_url && (
                  <img src={candidate.thumbnail_url} alt="" loading="lazy" />
                )}
                <strong>{furnitureLabel(candidate, i18n.language).name}</strong>
                <small>
                  {candidate.dimensions
                    ?.map((n) => Math.round(n * 100))
                    .join(" × ")}{" "}
                  cm
                </small>
                {current.source_asset_id === candidate.id && (
                  <small>{t("replacement.selected")}</small>
                )}
              </button>
            ))}
          </div>
        </section>
        <section
          className="replacement-preview"
          aria-label={t("replacement.preview")}
        >
          {selected ? (
            <>
              <h3>{furnitureLabel(selected, i18n.language).name}</h3>
              <DiyPreview
                retainPrevious
                loadRevision={revision}
                modelUrl={selected.model_url}
                frontDirection={selected.source === "builtin" ? 1 : -1}
                onModelReady={setLoadedUrl}
                onModelError={(value) => {
                  if (value) {
                    setError(value);
                    setLoadedUrl(null);
                  }
                }}
              />
              <OperationStatus
                active={preparing}
                failed={!!error}
                cancelled={!selected}
                operationKey={selected?.id}
                successLabel={t("replacement.checked")}
                background
                label={t("replacement.checking")}
              />
              {template && (
                <p
                  className={
                    fitError ? "replacement-warning" : "replacement-valid"
                  }
                  role="status"
                >
                  {fitError || t("replacement.fits")}
                </p>
              )}
              <p>{t("replacement.size")}</p>
            </>
          ) : (
            <p>{t("replacement.choose")}</p>
          )}
          {error && (
            <p role="alert">
              {displayApiError(error, t)}
              <button type="button" onClick={() => setRevision((v) => v + 1)}>
                {t("library.retry")}
              </button>
            </p>
          )}
        </section>
      </div>
      <footer>
        <button type="button" onClick={onClose}>
          {t("storage.cancel")}
        </button>
        <button
          type="button"
          className="primary-button"
          disabled={
            !next || preparing || !!error || loadedUrl !== selected?.model_url
          }
          onClick={() => {
            try {
              onCommit(replaceFurniture(document, index, template));
              onClose();
            } catch (e) {
              setError(e);
            }
          }}
        >
          {t("replacement.confirm")}
        </button>
      </footer>
    </dialog>
  );
}

export default function FurnitureReplacement({ document, index, onCommit }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        className="diy-library-trigger"
        onClick={() => setOpen(true)}
      >
        <ArrowLeftRight size={14} />
        {t("replacement.change")}
      </button>
      {open && (
        <ReplacementDialog
          document={document}
          index={index}
          onCommit={onCommit}
          onClose={() => setOpen(false)}
        />
      )}
    </>
  );
}
