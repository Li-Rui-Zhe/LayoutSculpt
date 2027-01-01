import { viewLabels } from "../sampleLabels.js";
import { displayApiError } from "../apiErrors.js";
import { useTranslation } from "react-i18next";
import ImageCompare from "./ImageCompare.jsx";
import { useState } from "react";
import {
  Archive,
  ArchiveRestore,
  Download,
  ImagePlus,
  Search,
  RefreshCw,
} from "lucide-react";
import Modal from "./Modal.jsx";
import { filterInteriorImages, imageBrief } from "./interiorImageState.js";
import { interiorExteriors } from "../hooks/interiorDraft.js";

function exteriorLabel(context) {
  const exterior = context?.exterior;
  if (!exterior || exterior === "auto") return "";
  return exterior === "custom"
    ? context.exteriorDescription
    : interiorExteriors[exterior];
}
export default function InteriorImageGallery({
  items,
  loading,
  error,
  onRetry,
  onCompose,
  onReuse,
  onArchive,
  onDownload,
  onCancel,
  action,
  sending,
}) {
  const { t, i18n } = useTranslation();
  items = items.map((item) => item.context?.projectId === "sample"
    ? { ...item, context: viewLabels(item.context, i18n.language) }
    : item);
  const dates = new Intl.DateTimeFormat(i18n.language, {
    dateStyle: "medium",
    timeStyle: "short",
  });
  const [selectedId, setSelectedId] = useState("");
  const [filters, setFilters] = useState({
    query: "",
    project: "",
    archived: false,
  });
  const [limit, setLimit] = useState(24);
  const selected = items.find((item) => item.id === selectedId);
  const filtered = filterInteriorImages(items, filters);
  const projects = [
    ...new Map(
      items.map((item) => [
        item.context?.projectId || "unlinked",
        item.context?.title || t("renders.historyUnlinked"),
      ]),
    ).entries(),
  ];
  const change = (patch) => {
    setFilters((v) => ({ ...v, ...patch }));
    setLimit(24);
  };
  function actions(item) {
    return (
      <div className="interior-gallery-actions">
        {item.image_url && (
          <button disabled={!!action} onClick={() => onDownload(item)}>
            <Download size={14} />
            {action === `download-${item.id}`
              ? t("renders.preparingDownload")
              : t("renders.download")}
          </button>
        )}
        <button disabled={sending || !!action} onClick={() => onReuse(item)}>
          <RefreshCw size={14} />
          {item.status === "failed"
            ? t("renders.retryThisView")
            : t("renders.reuseView")}
        </button>
        {item.status === "generating" ? (
          <button disabled={!!action} onClick={() => onCancel(item)}>
            {t("renders.cancelGeneration")}
          </button>
        ) : (
          <button disabled={!!action} onClick={() => onArchive(item)}>
            {item.archived ? (
              <ArchiveRestore size={14} />
            ) : (
              <Archive size={14} />
            )}
            {item.archived ? t("renders.restore") : t("renders.archive")}
          </button>
        )}
      </div>
    );
  }
  return (
    <div className="interior-gallery">
      <div className="interior-gallery-filters" hidden={!items.length}>
        <label className="interior-search">
          <Search size={16} />
          <input
            type="search"
            aria-label={t("renders.searchRenders")}
            placeholder={t("renders.searchProjectsRoomsOrDescriptions")}
            value={filters.query}
            onChange={(e) => change({ query: e.target.value })}
          />
        </label>
        <select
          aria-label={t("renders.filterRendersByProject")}
          value={filters.project}
          onChange={(e) => change({ project: e.target.value })}
        >
          <option value="">{t("renders.allProjects")}</option>
          {projects.map(([id, name]) => (
            <option key={id} value={id}>
              {name}
              {id !== "unlinked" && id !== "sample" ? ` · ${id.slice(0, 6)}` : ""}
            </option>
          ))}
        </select>
        <button
          aria-pressed={filters.archived}
          onClick={() => change({ archived: !filters.archived })}
        >
          <Archive size={14} />
          {filters.archived ? t("renders.backToActive") : t("renders.archived")}
        </button>
      </div>
      {loading && <p role="status">{t("renders.loadingLocalRenders")}</p>}
      {error && (
        <button className="text-button" onClick={onRetry}>
          {t("renders.reloadHistory")}
        </button>
      )}
      {!filtered.length && !loading && !error && (
        <div className="interior-gallery-empty">
          <ImagesPlaceholder />
          <h3>
            {items.length
              ? t("renders.noMatchingImages")
              : t("renders.createYourFirstRender")}
          </h3>
          <p>
            {items.length
              ? t("renders.tryAnotherKeywordOrProjectYou")
              : t("renders.yourImagesWillAppearHereWith")}
          </p>
          {!items.length && (
            <button className="primary-button" onClick={onCompose}>
              {t("renders.startCreating")}
            </button>
          )}
        </div>
      )}
      <ul
        className="interior-gallery-grid"
        aria-label={t("renders.renderHistory")}
      >
        {filtered.slice(0, limit).map((item) => (
          <li key={item.id} className="interior-gallery-card">
            <button
              className="interior-gallery-preview"
              onClick={() => setSelectedId(item.id)}
              aria-label={t("renders.viewRendersFor", {
                date: dates.format(new Date(item.created_at)),
              })}
            >
              <img
                src={item.thumbnail_url || item.view_url}
                loading="lazy"
                alt={
                  item.image_url
                    ? t("renders.renderThumbnail")
                    : t("renders.value3DSourceView")
                }
              />
              <span data-status={item.status}>
                {item.status === "ready"
                  ? t("renders.completed")
                  : item.status === "generating"
                    ? t("renders.generating")
                    : t("renders.incomplete")}
              </span>
            </button>
            <div className="interior-gallery-card-body">
              <strong>
                {item.context?.title || t("renders.previousView")}
                {item.context?.roomName ? ` · ${item.context.roomName}` : ""}
              </strong>
              <time dateTime={item.created_at}>
                {dates.format(new Date(item.created_at))}
              </time>
              {(item.prompt || exteriorLabel(item.context)) && (
                <p>{imageBrief(item) || exteriorLabel(item.context)}</p>
              )}
              {item.error && <small>{displayApiError(item, t)}</small>}
              {actions(item)}
            </div>
          </li>
        ))}
      </ul>
      {filtered.length > limit && (
        <button
          className="secondary-button"
          onClick={() => setLimit((v) => v + 24)}
        >
          {t("renders.loadMore", { limit, total: filtered.length })}
        </button>
      )}
      {selected && (
        <Modal
          title={t("renders.renderAnd3DSourceView")}
          className="capture-dialog interior-gallery-dialog"
          onClose={() => setSelectedId("")}
        >
          <div
            className={`interior-image-comparison${selected.image_url ? " has-result" : ""}`}
          >
            <figure>
              <img src={selected.view_url} alt={t("renders.original3DView")} />
              <figcaption>{t("renders.value3DSourceView")}</figcaption>
            </figure>
            {selected.image_url && (
              <figure>
                <img
                  src={selected.image_url}
                  alt={t("renders.savedAiRender")}
                />
                <figcaption>{t("renders.roomRender")}</figcaption>
              </figure>
            )}
          </div>
          <ImageCompare
            title={t("renders.enlargeComparison")}
            sources={[selected.view_url]}
            sourceLabel={t("renders.original3DView")}
            result={selected.image_url}
            resultLabel={t("renders.savedRender")}
          />
          {exteriorLabel(selected.context) && (
            <p className="interior-gallery-prompt">
              {t("renders.windowView")} {exteriorLabel(selected.context)}
            </p>
          )}
          {selected.prompt && (
            <p className="interior-gallery-prompt">{imageBrief(selected)}</p>
          )}
          {selected.error && (
            <p role="status">{displayApiError(selected, t)}</p>
          )}
          {actions(selected)}
          <p className="interior-stage-note">
            {t("renders.rendersShowTheAtmosphereReferTo")}
          </p>
        </Modal>
      )}
    </div>
  );
}
function ImagesPlaceholder() {
  return (
    <div className="interior-gallery-empty-icon">
      <ImagePlus size={30} />
    </div>
  );
}
