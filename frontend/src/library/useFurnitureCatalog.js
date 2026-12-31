import { useEffect, useMemo, useState } from "react";
import { contextValue, readContext, writeContext } from "../hooks/urlContext.js";
import { furnitureLabel } from "./catalogLabels.js";
import { matchesCatalog } from "./catalogFilters.js";

const pageSize = 48;
const defaults = {
  source: "all",
  sort: "source",
  query: "",
  category: "all",
  family: "all",
  style: "all",
  maxWidth: "",
  favoritesOnly: false,
  recentOnly: false,
  archivedOnly: false,
};

// 只持久化可分享的筛选项，收藏、归档、最近使用和尺寸仅在本次打开时有效。
const filterKeys = {
  query: "q",
  source: "librarySource",
  sort: "librarySort",
  category: "category",
  family: "family",
  style: "furnitureStyle",
};

function restoreCatalog(contextKey, embedded, initialAssetType) {
  let saved;
  try {
    saved = JSON.parse(sessionStorage.getItem(contextKey));
  } catch {
    // 浏览器禁用存储时仍然支持链接恢复。
  }
  const read = (key, fallback) =>
    embedded ? fallback : readContext(key, fallback);
  const filters = { ...defaults, source: "builtin" };
  for (const [key, param] of Object.entries(filterKeys)) {
    const fallback = contextValue(param, saved?.[key], filters[key]);
    filters[key] = read(param, fallback) || filters[key];
  }
  return {
    filters,
    assetType: read(
      "assetType",
      embedded ? initialAssetType : contextValue("assetType", saved?.assetType, initialAssetType),
    ),
    selectedId: read("libraryAsset", contextValue("libraryAsset", saved?.selectedId, null)),
  };
}

export function useFurnitureCatalog({
  items,
  preferences,
  language,
  active,
  embedded,
  currentJobId,
  initialAssetType,
}) {
  const contextKey = embedded
    ? `library-context:${currentJobId}`
    : "library-context:page";
  const [initial] = useState(() =>
    restoreCatalog(contextKey, embedded, initialAssetType),
  );
  const [assetType, setAssetType] = useState(initial.assetType);
  const [selectedId, setSelectedId] = useState(initial.selectedId);
  const [filters, setFilters] = useState(initial.filters);
  const [cardLimit, setCardLimit] = useState(pageSize);

  useEffect(() => {
    if (!active) return;
    const saved = { assetType, selectedId };
    const params = { assetType, libraryAsset: selectedId };
    for (const [key, param] of Object.entries(filterKeys)) {
      saved[key] = filters[key];
      params[param] = filters[key];
    }
    if (!embedded) writeContext(params);
    try {
      sessionStorage.setItem(contextKey, JSON.stringify(saved));
    } catch {}
  }, [active, embedded, contextKey, filters, assetType, selectedId]);

  function updateFilters(changes) {
    setFilters((current) => ({ ...current, ...changes }));
    setCardLimit(pageSize);
  }

  const compareNames = useMemo(() => {
    const collator = new Intl.Collator(language);
    const names = new Map(
      items.map((item) => [item.id, furnitureLabel(item, language).name]),
    );
    return (a, b) => collator.compare(names.get(a.id), names.get(b.id));
  }, [items, language]);
  const visible = useMemo(() => {
    const { sort, archivedOnly, recentOnly, favoritesOnly } = filters;
    return items
      .filter((item) => {
        const archived =
          item.archived || preferences.archived?.includes(item.id);
        if (archivedOnly !== !!archived) return false;
        if (recentOnly && !preferences.recent?.includes(item.id)) return false;
        if (favoritesOnly && !preferences.favorites?.includes(item.id))
          return false;
        return matchesCatalog(item, filters);
      })
      .sort((a, b) => {
        if (sort === "name") return compareNames(a, b);
        if (sort === "recent")
          return (
            (Date.parse(b.updated_at) || 0) - (Date.parse(a.updated_at) || 0)
          );
        return a.source.localeCompare(b.source) || compareNames(a, b);
      });
  }, [items, filters, preferences, compareNames]);

  return {
    assetType,
    setAssetType,
    setSelectedId,
    selected: visible.find((item) => item.id === selectedId) || visible[0],
    visible,
    filters,
    updateFilters,
    resetFilters: (values) => updateFilters({ ...defaults, ...values }),
    cardLimit,
    loadMore: () => setCardLimit((limit) => limit + pageSize),
  };
}
