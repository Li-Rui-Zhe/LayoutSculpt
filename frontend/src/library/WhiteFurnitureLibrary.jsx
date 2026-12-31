import { searchKey } from "../text.js";
import { useTranslation } from "react-i18next";
import { useState } from "react";
import { Search } from "lucide-react";
import {
  whiteFurnitureCatalog as catalog,
} from "../../../shared/white-model/templates.js";
import Modal from "../components/Modal.jsx";
import { dimensionLabel } from "./catalogFilters.js";
import WhiteFurniturePreview from "./WhiteFurniturePreview.jsx";
import "./whiteFurnitureLibrary.css";

const thumbnails = import.meta.glob(
  "../../../assets/white-model/thumbnails/*.webp",
  {
    eager: true,
    import: "default",
    query: "?url&no-inline",
  },
);
const items = Object.entries(catalog).map(([key, entry]) => ({
  ...entry,
  key,
  search: searchKey(
    [
      ...Object.values(entry.label),
      entry.kind,
      key,
      ...Object.values(entry.uses || {}).flatMap(Object.values),
      ...(entry.aliases || []),
    ].join(" "),
  ),
  thumbnail: thumbnails[`../../../assets/white-model/thumbnails/${key}.webp`],
  dimensionsLabel: dimensionLabel({ dimensions: entry.size }),
}));
const commonItems = items.filter((item) => item.common);

export default function WhiteFurnitureLibrary() {
  const { t, i18n } = useTranslation();
  const labelFor = (item) => item.label[i18n.language];
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState(null);
  const [showAll, setShowAll] = useState(false);
  const term = searchKey(query);
  const visible = term
    ? items.filter((item) => item.search.includes(term))
    : showAll
      ? items
      : commonItems;
  return (
    <section
      className="library-browser white-furniture-library"
      aria-label={t("library.white")}
    >
      <header className="white-furniture-heading">
        <div>
          <h2>{t("library.whiteTitle")}</h2>
          <p>{t("library.whiteTip")}</p>
        </div>
        <label className="library-search">
          <Search size={16} aria-hidden="true" />
          <input
            type="search"
            aria-label={t("library.whiteSearch")}
            placeholder={t("library.whitePlaceholder", { count: items.length })}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
        </label>
      </header>
      <div className="white-furniture-filters">
        {term ? (
          <span role="status">
            {t("library.found", { count: visible.length })}
          </span>
        ) : (
          <div
            className="library-tabs"
            role="group"
            aria-label={t("library.scope")}
          >
            <button
              type="button"
              aria-pressed={!showAll}
              onClick={() => setShowAll(false)}
            >
              {t("library.common", { count: commonItems.length })}
            </button>
            <button
              type="button"
              aria-pressed={showAll}
              onClick={() => setShowAll(true)}
            >
              {t("library.every", { count: items.length })}
            </button>
          </div>
        )}
      </div>
      <div className="library-cards">
        {visible.map((item) => (
          <button
            type="button"
            className="library-card"
            key={item.key}
            aria-label={t("library.showWhite", { name: labelFor(item) })}
            aria-haspopup="dialog"
            onClick={() => setSelected(item)}
          >
            <img
              className="white-furniture-thumbnail"
              src={item.thumbnail}
              alt=""
              loading="lazy"
              width="420"
              height="238"
            />
            <strong>{labelFor(item)}</strong>
            <small>{item.dimensionsLabel}</small>
          </button>
        ))}
      </div>
      {visible.length === 0 && (
        <div className="library-empty">
          <p>{t("library.noMatches", { query: query.trim() })}</p>
          <button
            className="secondary-button"
            onClick={() => {
              setShowAll(true);
              setQuery("");
            }}
          >
            {t("library.showTemplates")}
          </button>
        </div>
      )}
      {selected && (
        <Modal
          className="white-furniture-dialog"
          title={labelFor(selected)}
          onClose={() => setSelected(null)}
        >
          <WhiteFurniturePreview item={selected} name={labelFor(selected)} />
          <p>{t("library.reference", { size: selected.dimensionsLabel })}</p>
        </Modal>
      )}
    </section>
  );
}
