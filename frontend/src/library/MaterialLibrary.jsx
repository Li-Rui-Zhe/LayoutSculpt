import { limitText } from "../text.js";
import { useTranslation } from "react-i18next";
import { useRef, useState } from "react";
import useLibraryPreview from "./useLibraryPreview.jsx";
import { Search, Upload, Star, Check } from "lucide-react";
import { materials, materialCategories } from "../catalog.js";
import {
  loadCustomTextures,
  useCustomTextures,
} from "../materials/customTextures.js";
import { api } from "../api.js";
import { displayApiError } from "../apiErrors.js";
import { useLibraryPreferences } from "../hooks/useLibraryPreferences.js";
import MaterialSample from "../components/MaterialSample.jsx";
import ArchitecturePreview from "./ArchitecturePreview.jsx";
import "./architecture.css";
import { materialLabel, matchesMaterial } from "../materials/labels.js";
export default function MaterialLibrary({
  rooms = [],
  onApply,
  targetName,
  floorOnly = false,
  initialRoomId = "all",
  initialCategory = "walls",
  onCategoryChange,
}) {
  const { t, i18n } = useTranslation();
  const labels = {
    walls: t("finishes.walls"),
    floor: t("finishes.floor"),
    fabric: t("finishes.fabric"),
  };
  const titles = {
    walls: t("finishes.wallTitle"),
    floor: t("finishes.floorTitle"),
    fabric: t("finishes.fabricTitle"),
  };
  const labelFor = (item) => materialLabel(item, i18n.language);
  const textureStatus = useCustomTextures();
  const texturePicker = useRef(null);
  const [uploading, setUploading] = useState(false),
    [uploadError, setUploadError] = useState("");
  const prefs = useLibraryPreferences();
  const [onlyFavorites, setOnlyFavorites] = useState(false);
  const [category, setCategory] = useState(
    floorOnly ? "floor" : initialCategory,
  );
  const [query, setQuery] = useState("");
  const [selectedId, setSelectedId] = useState(null);
  const [roomId, setRoomId] = useState(initialRoomId);
  const options = materials.filter(
    (m) =>
      (!onlyFavorites || prefs.value.favorites?.includes(`material:${m.id}`)) &&
      materialCategories[category].includes(m.id) &&
      matchesMaterial(m, query),
  );
  const selected = options.find((m) => m.id === selectedId) || options[0];
  const { cards, inspector, showPreview, backButton, previewImport } =
    useLibraryPreview(selected?.id);
  const target = rooms.some((r) => r.id === roomId) ? roomId : "all";
  return (
    <>
      <input
        type="file"
        ref={texturePicker}
        hidden
        accept="image/png,image/jpeg,image/webp"
        onChange={async (e) => {
          const f = e.target.files?.[0];
          e.target.value = "";
          if (!f) return;
          setUploading(true);
          setUploadError("");
          try {
            const form = new FormData();
            form.append("file", f);
            form.append("name", limitText(f.name.replace(/\.[^.]+$/, ""), 60));
            const material = await api("/materials/custom", {
              method: "POST",
              body: form,
            });
            await loadCustomTextures(true);
            setOnlyFavorites(false);
            setQuery("");
            setSelectedId(material.id);
            previewImport(material.id);
          } catch (e) {
            setUploadError(e);
          } finally {
            setUploading(false);
          }
        }}
      />
      {uploadError && <p role="alert">{displayApiError(uploadError, t)}</p>}
      {textureStatus.error && (
        <p role="alert">
          {t("finishes.sync", { error: displayApiError(textureStatus.error, t) })}{" "}
          <button onClick={() => loadCustomTextures(true)}>
            {t("library.retry")}
          </button>
        </p>
      )}
      {!!textureStatus.unavailable.length && (
        <p role="status">
          {t("finishes.missing", { count: textureStatus.unavailable.length })}
        </p>
      )}
      <div className="library-filters library-material-filters">
        <button
          className="secondary-button"
          disabled={uploading}
          onClick={() => texturePicker.current.click()}
        >
          <Upload size={14} />
          {uploading ? t("finishes.importing") : t("finishes.importTexture")}
        </button>
        <button
          className="material-favorite-button"
          aria-pressed={onlyFavorites}
          onClick={() => setOnlyFavorites(!onlyFavorites)}
        >
          <Star size={14} fill={onlyFavorites ? "currentColor" : "none"} />
          {t("library.favorites")}
        </button>
        <div
          className="library-tabs library-material-tabs"
          aria-label={t("finishes.use")}
        >
          {Object.entries(labels)
            .filter(([id]) => (floorOnly ? id === "floor" : id !== "fabric"))
            .map(([id, label]) => (
              <button
                key={id}
                aria-pressed={id === category}
                onClick={() => {
                  setCategory(id);
                  onCategoryChange?.(id);
                }}
              >
                {label}
              </button>
            ))}
        </div>
        <label className="library-search">
          <Search size={15} />
          <input
            type="search"
            className="material-search"
            aria-label={t("finishes.search")}
            placeholder={t("finishes.hint")}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </label>
      </div>
      <div className="library-content">
        <div className="library-browser">
          <div className="library-result-label">
            <h2>
              {titles[category]} <span>{options.length}</span>
            </h2>
            <span>{t("finishes.select")}</span>
          </div>
          <div
            ref={cards}
            className="library-cards"
            aria-label={t("finishes.list")}
          >
            {options.map((m) => (
              <button
                key={m.id}
                className="library-card material-card"
                aria-pressed={selected?.id === m.id}
                onClick={() => {
                  setSelectedId(m.id);
                  showPreview();
                }}
              >
                <div className="library-material-swatch">
                  <MaterialSample material={m} className="material-sample" />
                  {selected?.id === m.id && (
                    <i className="library-card-check" aria-hidden="true">
                      <Check size={12} />
                    </i>
                  )}
                </div>
                <strong>{labelFor(m).name}</strong>
                <small>{labelFor(m).sub}</small>
              </button>
            ))}
          </div>
          {!options.length && (
            <div className="library-empty">
              <p>
                {onlyFavorites ? t("finishes.noFavorites") : t("finishes.none")}
              </p>
              {(onlyFavorites || query) && (
                <button
                  className="secondary-button"
                  onClick={() => {
                    setOnlyFavorites(false);
                    setQuery("");
                  }}
                >
                  {t("finishes.show", { category: labels[category] })}
                </button>
              )}
            </div>
          )}
        </div>
        <aside
          ref={inspector}
          className="library-inspector material-inspector"
          hidden={!selected}
        >
          {selected && (
            <>
              {backButton}
              <div className="library-selection">
                <span>
                  {selected.recipe
                    ? t("finishes.diy")
                    : selected.id.startsWith("texture:")
                      ? t("finishes.custom")
                      : t("finishes.builtin")}{" "}
                  · {labels[category]}
                </span>
                <h2>{labelFor(selected).name}</h2>
                <button
                  disabled={!prefs.ready}
                  onClick={() =>
                    prefs.change("favorites", `material:${selected.id}`)
                  }
                >
                  {prefs.value.favorites?.includes(`material:${selected.id}`)
                    ? t("finishes.saved")
                    : t("finishes.save")}
                </button>
                <p>{labelFor(selected).sub}</p>
              </div>
              {category === "walls" ? (
                <ArchitecturePreview
                  material={selected}
                  interactive
                  label={t("finishes.wallPreview", {
                    name: labelFor(selected).name,
                  })}
                />
              ) : (
                <MaterialSample
                  material={selected}
                  className="material-large-sample"
                />
              )}
              <dl className="library-metadata">
                <div>
                  <dt>{t("finishes.type")}</dt>
                  <dd>{labelFor(selected).family}</dd>
                </div>
                <div>
                  <dt>{t("finishes.finish")}</dt>
                  <dd>{labelFor(selected).finish}</dd>
                </div>
                <div>
                  <dt>{t("finishes.areas")}</dt>
                  <dd>
                    {Object.entries(materialCategories)
                      .filter(([, ids]) => ids.includes(selected.id))
                      .map(([id]) => labels[id])
                      .join(" / ")}
                  </dd>
                </div>
              </dl>
              <p className="library-note">{labelFor(selected).usage}</p>
              {onApply && (
                <div className="library-placement">
                  <strong>{targetName || t("library.current")}</strong>
                  {category === "floor" && (
                    <label>
                      {t("finishes.target")}
                      <select
                        aria-label={t("finishes.floorTarget")}
                        value={target}
                        onChange={(e) => setRoomId(e.target.value)}
                      >
                        <option value="all">{t("finishes.all")}</option>
                        {rooms.map((room) => (
                          <option key={room.id} value={room.id}>
                            {room.name}
                          </option>
                        ))}
                      </select>
                    </label>
                  )}
                  <button
                    className="primary-button"
                    onClick={() =>
                      onApply({
                        materialId: selected.id,
                        category,
                        roomId: target,
                      })
                    }
                  >
                    {floorOnly ? t("finishes.draft") : t("finishes.preview")}
                  </button>
                  <small>
                    {category === "floor"
                      ? target === "all"
                        ? t("finishes.whole")
                        : t("finishes.single")
                      : category === "fabric"
                        ? t("finishes.soft")
                        : t("finishes.wall")}
                  </small>
                </div>
              )}
              <p className="library-note">
                {floorOnly
                  ? t("finishes.saveDraft")
                  : t("finishes.savePreview")}
              </p>
            </>
          )}
        </aside>
      </div>
    </>
  );
}
