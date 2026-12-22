import { useState } from "react";
import { Search } from "lucide-react";
import {
  furnitureUseLabels,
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
  search: [
    entry.label,
    entry.kind,
    key,
    ...entry.catalog.map((id) => furnitureUseLabels.get(id)),
    key === "wardrobe" ? "衣柜 食品柜 家政柜 浴室柜" : "",
  ]
    .join(" ")
    .toLowerCase(),
  thumbnail: thumbnails[`../../../assets/white-model/thumbnails/${key}.webp`],
  dimensionsLabel: dimensionLabel({ dimensions: entry.size }),
}));
const commonItems = items.filter((item) => item.common);

export default function WhiteFurnitureLibrary() {
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState(null);
  const [showAll, setShowAll] = useState(false);
  const term = query.trim().toLowerCase();
  const visible = term
    ? items.filter((item) => item.search.includes(term))
    : showAll
      ? items
      : commonItems;
  return (
    <section
      className="library-browser white-furniture-library"
      aria-label="白模家具目录"
    >
      <header className="white-furniture-heading">
        <div>
          <h2>白模家具模板</h2>
          <p>真实漫游会按家具类型和尺寸自动匹配模板，供 AI 生图参考。</p>
        </div>
        <label className="library-search">
          <Search size={16} aria-hidden="true" />
          <input
            type="search"
            aria-label="搜索白模家具"
            placeholder={`搜索全部 ${items.length} 款，如上下铺、水槽…`}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
        </label>
      </header>
      <div className="white-furniture-filters">
        {term ? (
          <span role="status">全库找到 {visible.length} 款</span>
        ) : (
          <div className="library-tabs" role="group" aria-label="白模家具范围">
            <button
              type="button"
              aria-pressed={!showAll}
              onClick={() => setShowAll(false)}
            >
              常用 {commonItems.length} 款
            </button>
            <button
              type="button"
              aria-pressed={showAll}
              onClick={() => setShowAll(true)}
            >
              全部 {items.length} 款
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
            aria-label={`查看${item.label}白模`}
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
            <strong>{item.label}</strong>
            <small>{item.dimensionsLabel}</small>
          </button>
        ))}
      </div>
      {visible.length === 0 && (
        <div className="library-empty">
          <p>没有找到“{query.trim()}”</p>
          <button
            className="secondary-button"
            onClick={() => {
              setShowAll(true);
              setQuery("");
            }}
          >
            查看全部模板
          </button>
        </div>
      )}
      {selected && (
        <Modal
          className="white-furniture-dialog"
          title={selected.label}
          onClose={() => setSelected(null)}
        >
          <WhiteFurniturePreview item={selected} />
          <p>参考尺寸（宽 × 深 × 高）　{selected.dimensionsLabel}</p>
        </Modal>
      )}
    </section>
  );
}
