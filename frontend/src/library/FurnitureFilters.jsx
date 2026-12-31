import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import { Clock3, Search, SlidersHorizontal, Star } from "lucide-react";
import { catalogFacets } from "./catalogFilters.js";
import { facetLabel } from "./catalogLabels.js";

export default function FurnitureFilters({
  items,
  loading,
  sources,
  filters,
  update,
  reset,
}) {
  const { t, i18n } = useTranslation();
  const {
    source,
    category,
    family,
    style,
    sort,
    query,
    maxWidth,
    favoritesOnly,
    recentOnly,
    archivedOnly,
  } = filters;
  const {
    rooms: categories,
    families,
    styles,
  } = useMemo(
    () => catalogFacets(items, source, category, i18n.language),
    [items, source, category, i18n.language],
  );
  return (
    <div className="library-filters library-model-filters">
      <div
        className="library-tabs library-source-tabs"
        aria-label={t("library.source")}
      >
        {Object.entries(sources).map(([id, name]) => (
          <button
            key={id}
            aria-pressed={source === id}
            onClick={() =>
              update({
                source: id,
                category: "all",
                family: "all",
                style: "all",
              })
            }
          >
            {name}
            <small>
              {loading && !items.length
                ? "—"
                : id === "all"
                  ? items.length
                  : items.filter((i) => i.source === id).length}
            </small>
          </button>
        ))}
      </div>
      <div className="library-filter-main">
        <label className="library-search">
          <Search size={15} />
          <input
            type="search"
            aria-label={t("library.search")}
            placeholder={t("library.hint")}
            value={query}
            onChange={(e) => update({ query: e.target.value })}
          />
        </label>
        <select
          aria-label={t("library.room")}
          value={category}
          onChange={(e) =>
            update({ category: e.target.value, family: "all", style: "all" })
          }
        >
          <option value="all">{t("library.allRooms")}</option>
          {categories.map((label) => (
            <option key={label} value={label}>
              {facetLabel(label, i18n.language)}
            </option>
          ))}
        </select>
        <select
          aria-label={t("library.family")}
          value={family}
          onChange={(e) => update({ family: e.target.value })}
        >
          <option value="all">{t("library.allCategories")}</option>
          {families.map((f) => (
            <option key={f} value={f}>
              {facetLabel(f, i18n.language)}
            </option>
          ))}
        </select>
        <select
          aria-label={t("library.style")}
          value={style}
          onChange={(e) => update({ style: e.target.value })}
        >
          <option value="all">{t("library.allStyles")}</option>
          {styles.map((s) => (
            <option key={s} value={s}>
              {facetLabel(s, i18n.language)}
            </option>
          ))}
        </select>
        <select
          aria-label={t("library.sort")}
          value={sort}
          onChange={(e) => update({ sort: e.target.value })}
        >
          <option value="source">{t("library.sourceOrder")}</option>
          <option value="recent">{t("library.recent")}</option>
          <option value="name">{t("library.nameOrder")}</option>
        </select>
      </div>
      <div className="library-filter-options">
        <button
          aria-pressed={favoritesOnly}
          onClick={() => update({ favoritesOnly: !favoritesOnly })}
        >
          <Star size={14} fill={favoritesOnly ? "currentColor" : "none"} />
          {t("library.favorites")}
        </button>
        <button onClick={() => reset()}>{t("library.reset")}</button>
        <details className="library-extra-filters">
          <summary>
            <SlidersHorizontal size={14} />
            {t("library.more")}
          </summary>
          <div>
            <button
              aria-pressed={archivedOnly}
              onClick={() => update({ archivedOnly: !archivedOnly })}
            >
              {t("library.archived")}
            </button>
            <button
              aria-pressed={recentOnly}
              onClick={() => update({ recentOnly: !recentOnly })}
            >
              <Clock3 size={14} />
              {t("library.used")}
            </button>
            <label>
              {t("library.width")}{" "}
              <input
                aria-label={t("library.maxWidth")}
                type="number"
                min=".1"
                max="60"
                step=".1"
                value={maxWidth}
                placeholder={t("library.any")}
                onChange={(e) => update({ maxWidth: e.target.value })}
              />{" "}
              m
            </label>
          </div>
        </details>
      </div>
    </div>
  );
}
