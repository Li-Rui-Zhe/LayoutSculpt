import { displayApiError } from "../apiErrors.js";
import { useFurnitureCatalog } from "./useFurnitureCatalog.js";
import { useLibraryPlacement } from "./useLibraryPlacement.js";
import FurnitureFilters from "./FurnitureFilters.jsx";
import { useTranslation } from "react-i18next";
import WorkspaceSidebar from "../components/WorkspaceSidebar.jsx";
import Modal from "../components/Modal.jsx";
import ProjectTargetSelect from "./ProjectTargetSelect.jsx";
import { useEffect, useRef, useState } from "react";
import useLibraryPreview from "./useLibraryPreview.jsx";
import {
  Box,
  Boxes,
  ChevronLeft,
  ChevronRight,
  RotateCcw,
  Download,
  Sparkles,
  ArrowUpRight,
  Palette,
  Upload,
  Check,
  BrickWall,
  LampDesk,
} from "lucide-react";
import { api } from "../api.js";
import DiyPreview from "../diy/DiyPreview.jsx";
import OperationStatus from "../components/OperationStatus.jsx";
import "./library.css";
import "./libraryWorkspace.css";
import { useLibraryPreferences } from "../hooks/useLibraryPreferences.js";
import MaterialLibrary from "./MaterialLibrary.jsx";
import ArchitectureLibrary from "./ArchitectureLibrary.jsx";
import LightingLibrary from "./LightingLibrary.jsx";
import WhiteFurnitureLibrary from "./WhiteFurnitureLibrary.jsx";
import AssetManager from "./AssetManager.jsx";
import { readContext, writeContext } from "../hooks/urlContext.js";
import {
  dimensionLabel,
  fileSizeLabel,
} from "./catalogFilters.js";
import { furnitureLabel } from "./catalogLabels.js";

function Thumbnail({ item }) {
  const { i18n } = useTranslation();
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [item.thumbnail_url]);
  return item.thumbnail_url && !failed ? (
    <img
      src={item.thumbnail_url}
      alt={furnitureLabel(item, i18n.language).name}
      loading="lazy"
      onError={() => setFailed(true)}
    />
  ) : (
    <>
      <Box size={32} />
      <span>GLB</span>
    </>
  );
}

export default function AssetLibrary({
  onEditDiy = null,
  onOpenJob = null,
  onCreate,
  onPlace,
  onClose,
  jobs = [],
  currentJobId = "",
  targetName = "",
  active = true,
  materialRooms = [],
  onApplyMaterial,
  materialTargetName = "",
  floorOnly = false,
  initialAssetType = "models",
  materialRoomId = "all",
  architectureJob,
  architectureDocument,
  selectedWallId = "",
  onApplyBoundary,
  onSelectArchitectureProject = null,
}) {
  const { t, i18n } = useTranslation();
  const sources = {
    all: t("library.all"),
    builtin: t("library.builtin"),
    imported: t("library.imported"),
    diy: t("library.diy"),
    generated: t("library.generated"),
    sample: t("library.sample"),
  };
  const labelFor = (item) => furnitureLabel(item, i18n.language);
  const importPicker = useRef(null);
  const pendingImport = useRef(null);
  const [importOpen, setImportOpen] = useState(false);
  const [importError, setImportError] = useState("");
  const [importUnit, setImportUnit] = useState("m");
  const [importRotation, setImportRotation] = useState("0");
  const [importing, setImporting] = useState(false);
  const preferences = useLibraryPreferences();
  const favorites = preferences.value.favorites || [];
  const toggleFavorite = (id) => preferences.change("favorites", id);
  const [materialCategory, setMaterialCategory] = useState(
    floorOnly ? "floor" : readContext("materialCategory", "walls"),
  );
  const [targetId, setTargetId] = useState(currentJobId);
  useEffect(() => {
    setTargetId(currentJobId);
  }, [currentJobId]);
  const [opening, setOpening] = useState(false),
    [openError, setOpenError] = useState("");
  const [openOrigin, setOpenOrigin] = useState("header");
  const openLock = useRef(false);
  const openAction = async (callback, origin = "header") => {
    if (openLock.current) return;
    openLock.current = true;
    setOpening(true);
    setOpenError("");
    setOpenOrigin(origin);
    try {
      await callback();
    } catch (error) {
      setOpenError(error);
    } finally {
      openLock.current = false;
      setOpening(false);
    }
  };
  const [items, setItems] = useState([]);
  const {
    assetType, setAssetType, setSelectedId, selected, visible,
    filters, updateFilters, resetFilters, cardLimit, loadMore,
  } = useFurnitureCatalog({
    items, preferences: preferences.value, active, embedded: !!onClose,
    currentJobId, initialAssetType, language: i18n.language,
  });
  const [loading, setLoading] = useState(true),
    [error, setError] = useState(""),
    [revision, setRevision] = useState(0),
    [info, setInfo] = useState(null);
  useEffect(() => {
    let alive = true;
    setLoading(true);
    setError("");
    api("/library/assets")
      .then((v) => {
        if (!alive) return;
        setItems(v.items);
        const imported = pendingImport.current;
        if (!imported) return;
        pendingImport.current = null;
        const { id } = imported;
        if (id) {
          setSelectedId(id);
          previewImport(id);
        }
      })
      .catch((e) => {
        if (alive) setError(e);
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [revision]);
  const { cards, inspector, showPreview, backButton, previewImport } =
    useLibraryPreview(selected?.id);
  const selectedLabel = selected && labelFor(selected);
  const choose = (id) => {
    setSelectedId(id);
    showPreview();
  };
  const variants =
    selected?.family && selected.source === "builtin"
      ? items.filter(
          (i) =>
            i.source === "builtin" &&
            i.family === selected.family &&
            !preferences.value.archived?.includes(i.id),
        )
      : [];
  useEffect(() => setOpenError(""), [selected?.id]);
  const { scale, setScale, placing, placeError, place } = useLibraryPlacement({
    assetId: selected?.id, targetId, active: active && assetType === "models",
    onPlace, preferences,
  });
  useEffect(() => setInfo(null), [selected?.model_url]);
  return (
    <section
      className="asset-library-page library-workspace"
      aria-label={t("library.page")}
    >
      {importOpen && (
        <Modal
          className="workspace-help library-import"
          title={t("library.import3d")}
          onClose={() => {
            if (!importing) setImportOpen(false);
          }}
        >
          <label>
            {t("library.unit")}
            <select
              aria-label={t("library.importUnit")}
              value={importUnit}
              disabled={importing}
              onChange={(e) => setImportUnit(e.target.value)}
            >
              <option value="m">{t("library.meter")}</option>
              <option value="cm">{t("library.centimeter")}</option>
              <option value="mm">{t("library.millimeter")}</option>
            </select>
          </label>
          <label>
            {t("library.orientation")}
            <select
              aria-label={t("library.importOrientation")}
              value={importRotation}
              disabled={importing}
              onChange={(e) => setImportRotation(e.target.value)}
            >
              {[0, 90, 180, 270].map((v) => (
                <option key={v} value={v}>
                  {t("library.rotate", { angle: v })}
                </option>
              ))}
            </select>
          </label>
          {importError && (
            <p className="form-error" role="alert">
              {displayApiError(importError, t)}
            </p>
          )}
          <button
            className="primary-button"
            disabled={importing}
            onClick={() => importPicker.current.click()}
          >
            <Upload size={16} />
            {importing ? t("library.importing") : t("library.chooseFile")}
          </button>
          <input
            ref={importPicker}
            hidden
            type="file"
            accept=".glb"
            onChange={async (e) => {
              const file = e.target.files[0];
              if (!file || importing) return;
              e.target.value = "";
              setImporting(true);
              setImportError("");
              try {
                const form = new FormData();
                form.append("file", file);
                form.append("unit", importUnit);
                form.append("rotation", importRotation);
                pendingImport.current = await api("/library/import", {
                  method: "POST",
                  body: form,
                });
                resetFilters({ source: "imported", sort: "recent" });
                setRevision((r) => r + 1);
                setImportOpen(false);
              } catch (error) {
                setImportError(error);
              } finally {
                setImporting(false);
              }
            }}
          />
        </Modal>
      )}
      <header className="diy-page-heading library-heading">
        <div className="library-title-group">
          <span className="creative-page-mark">
            <Boxes size={25} strokeWidth={1.5} />
          </span>
          <div>
            <h1>
              {t("library.title")}{" "}
              <small>
                {assetType === "models"
                  ? loading && !items.length
                    ? t("library.loading")
                    : t("library.modelCount", { count: items.length })
                  : assetType === "architecture"
                    ? t("library.architecture")
                    : assetType === "lighting"
                      ? t("library.lighting")
                      : assetType === "white-model"
                        ? t("library.roam")
                        : t("library.materials")}
              </small>
            </h1>
          </div>
        </div>
        {onClose && (
          <button className="secondary-button" onClick={onClose}>
            {t("library.editor")}
          </button>
        )}
        {assetType === "white-model" && (
          <button
            type="button"
            className="text-button white-template-link"
            onClick={() => setAssetType("models")}
          >
            <ChevronLeft size={14} aria-hidden="true" />
            {t("library.backModels")}
          </button>
        )}
        <div className="library-actions" hidden={assetType === "white-model"}>
          <AssetManager onChange={() => setRevision((r) => r + 1)} />
          {assetType === "models" && (
            <button
              className="secondary-button"
              aria-haspopup="dialog"
              onClick={() => {
                setImportError("");
                setImportOpen(true);
              }}
            >
              <Upload size={14} />
              {t("library.importAssets")}
            </button>
          )}
          <button
            className="secondary-button"
            disabled={loading}
            onClick={() => setRevision((r) => r + 1)}
          >
            <RotateCcw size={14} />
            {t("library.refresh")}
          </button>
          <button
            className="primary-button"
            hidden={["architecture", "lighting"].includes(assetType)}
            disabled={!onCreate || opening}
            onClick={() =>
              openAction(() =>
                onCreate(
                  assetType === "materials"
                    ? floorOnly
                      ? "floor"
                      : materialCategory
                    : "furniture",
                ),
              )
            }
          >
            <Sparkles size={14} />
            {opening ? t("library.opening") : t("library.create")}
          </button>
        </div>
      </header>
      {openError && openOrigin === "header" && (
        <p className="diy-error" role="alert">
          {t("library.openError", { error: displayApiError(openError, t) })}
        </p>
      )}
      <div className="asset-sidebar-layout">
        <WorkspaceSidebar
          label={t("library.sidebar")}
          className="asset-filter-sidebar"
          compactToggle={assetType === "models" ? t("library.filter") : null}
          header={
            <div className="library-navigation">
              <div
                className="library-tabs library-type-tabs"
                aria-label={t("library.type")}
              >
                <button
                  aria-pressed={
                    assetType === "models" || assetType === "white-model"
                  }
                  onClick={() => setAssetType("models")}
                >
                  <Box size={16} />
                  {t("library.models")}
                </button>
                <button
                  aria-pressed={assetType === "materials"}
                  onClick={() => setAssetType("materials")}
                >
                  <Palette size={16} />
                  {t("library.materials")}
                </button>
                <button
                  aria-pressed={assetType === "architecture"}
                  onClick={() => setAssetType("architecture")}
                >
                  <BrickWall size={16} />
                  {t("library.architecture")}
                </button>
                <button
                  aria-pressed={assetType === "lighting"}
                  onClick={() => setAssetType("lighting")}
                >
                  <LampDesk size={16} />
                  {t("library.lighting")}
                </button>
              </div>
            </div>
          }
        >
          {assetType === "models" && (
            <FurnitureFilters
              items={items}
              loading={loading}
              sources={sources}
              filters={filters}
              update={updateFilters}
              reset={resetFilters}
            />
          )}
        </WorkspaceSidebar>
        <div className="asset-sidebar-body">
          {assetType === "white-model" ? (
            <WhiteFurnitureLibrary />
          ) : assetType === "lighting" ? (
            <LightingLibrary
              job={architectureJob}
              jobs={jobs}
              onSelectProject={onSelectArchitectureProject}
              onApply={onApplyBoundary}
            />
          ) : assetType === "architecture" ? (
            <ArchitectureLibrary
              refreshKey={revision}
              job={architectureJob}
              document={architectureDocument}
              selectedWallId={selectedWallId}
              onApply={onApplyBoundary}
              jobs={jobs}
              onSelectProject={onSelectArchitectureProject}
            />
          ) : assetType === "materials" ? (
            <MaterialLibrary
              rooms={materialRooms}
              onApply={onApplyMaterial}
              targetName={
                materialTargetName || targetName || t("library.current")
              }
              floorOnly={floorOnly}
              initialRoomId={materialRoomId}
              initialCategory={materialCategory}
              onCategoryChange={(category) => {
                setMaterialCategory(category);
                if (!onClose) writeContext({ materialCategory: category });
              }}
            />
          ) : (
            <>
              {preferences.error && (
                <p className="form-error" role="status">
                  {t("library.pending")}
                  <button className="text-button" onClick={preferences.reload}>
                    {t("library.retrySync")}
                  </button>
                </p>
              )}
              {error && (
                <div className="diy-error" role="alert">
                  {displayApiError(error, t)}
                  <button onClick={() => setRevision((r) => r + 1)}>
                    {t("library.retry")}
                  </button>
                </div>
              )}
              <OperationStatus
                active={loading}
                failed={!!error}
                successLabel={t("library.updated")}
                background={items.length > 0}
                label={
                  items.length ? t("library.refreshing") : t("library.reading")
                }
              />
              <div className="library-content">
                <div className="library-browser">
                  <div className="library-result-label">
                    <h2>
                      {t("library.assets")}{" "}
                      <span>
                        {loading && !items.length ? "—" : visible.length}
                      </span>
                    </h2>
                    {!onClose && (
                      <button
                        type="button"
                        className="text-button white-template-link"
                        onClick={() => setAssetType("white-model")}
                      >
                        {t("library.templates")}
                        <ChevronRight size={14} aria-hidden="true" />
                      </button>
                    )}
                  </div>
                  <div
                    ref={cards}
                    className="library-cards"
                    aria-label={t("library.list")}
                  >
                    {visible.slice(0, cardLimit).map((item) => (
                      <button
                        className="library-card"
                        key={item.id}
                        aria-pressed={selected?.id === item.id}
                        onClick={() => choose(item.id)}
                      >
                        <div className={`library-card-symbol ${item.source}`}>
                          {selected?.id === item.id && (
                            <i
                              className="library-card-check"
                              aria-hidden="true"
                            >
                              <Check size={12} />
                            </i>
                          )}
                          <Thumbnail item={item} />
                        </div>
                        <strong>{labelFor(item).name}</strong>
                        <small>
                          {labelFor(item).family ||
                            labelFor(item).category ||
                            sources[item.source]}{" "}
                          · {labelFor(item).variant || sources[item.source]}
                        </small>
                        {item.dimensions && (
                          <span className="library-card-dimensions">
                            {dimensionLabel(item)}
                          </span>
                        )}
                      </button>
                    ))}
                  </div>
                  {visible.length > cardLimit && (
                    <button
                      className="secondary-button"
                      onClick={loadMore}
                    >
                      {t("library.load", {
                        shown: Math.min(cardLimit, visible.length),
                        total: visible.length,
                      })}
                    </button>
                  )}
                  {!loading && !visible.length && (
                    <div className="library-empty">
                      <Boxes size={36} />
                      <h2>{t("library.none")}</h2>
                      <p>{t("library.tryAgain")}</p>
                      <button
                        className="secondary-button"
                        onClick={() => resetFilters()}
                      >
                        {t("library.showAll")}
                      </button>
                    </div>
                  )}
                </div>
                <aside
                  className="library-inspector"
                  aria-label={t("library.preview")}
                  ref={inspector}
                  hidden={!selected}
                >
                  {selected && (
                    <>
                      {backButton}
                      <div className="library-selection">
                        <div className="library-selection-actions">
                          <button
                            className="text-button"
                            disabled={!preferences.ready}
                            onClick={async () => {
                              if (selected.source !== "imported") {
                                preferences.change("archived", selected.id);
                                return;
                              }
                              try {
                                await api("/library/manage", {
                                  method: "POST",
                                  headers: {
                                    "Content-Type": "application/json",
                                  },
                                  body: JSON.stringify({
                                    id: selected.id,
                                    archived: !(
                                      selected.archived ||
                                      preferences.value.archived?.includes(
                                        selected.id,
                                      )
                                    ),
                                  }),
                                });
                                if (
                                  preferences.value.archived?.includes(
                                    selected.id,
                                  )
                                )
                                  preferences.change("archived", selected.id);
                                setRevision((r) => r + 1);
                              } catch (e) {
                                setError(e);
                              }
                            }}
                          >
                            {selected.archived ||
                            preferences.value.archived?.includes(selected.id)
                              ? t("library.restore")
                              : t("library.archive")}
                          </button>
                          <button
                            className="text-button"
                            onClick={() => toggleFavorite(selected.id)}
                          >
                            {favorites.includes(selected.id)
                              ? t("library.starred")
                              : t("library.star")}
                          </button>
                          <span>{sources[selected.source]}</span>
                        </div>
                        <h2>{selectedLabel.name}</h2>
                        <p>
                          {selected.family
                            ? `${selectedLabel.category} / ${selectedLabel.family} / ${selectedLabel.variant}`
                            : selected.filename}
                        </p>
                        {["imported", "diy"].includes(selected.source) && (
                          <label className="library-ai-option">
                            <input
                              type="checkbox"
                              disabled={
                                !preferences.ready || !!preferences.error
                              }
                              checked={
                                preferences.value.aiEnabled?.includes(
                                  selected.id,
                                ) || false
                              }
                              onChange={() =>
                                preferences.change("aiEnabled", selected.id)
                              }
                            />
                            {t("library.automatic")}
                            <small>{t("library.manual")}</small>
                          </label>
                        )}
                      </div>
                      <DiyPreview
                        defaultGrid={false}
                        modelUrl={selected.model_url}
                        onInfo={setInfo}
                        frontDirection={selected.source === "builtin" ? 1 : -1}
                      />
                      {selected.description && (
                        <p className="library-description">
                          {selectedLabel.description}
                        </p>
                      )}
                      {variants.length > 1 && (
                        <section
                          className="library-variants"
                          aria-label={t("library.variants")}
                        >
                          <header>
                            <strong>
                              {t("library.variantTitle", {
                                family: selectedLabel.family,
                              })}
                            </strong>
                            <small>
                              {t("library.variantsCount", {
                                count: variants.length,
                              })}
                            </small>
                          </header>
                          <div>
                            {variants.map((item) => (
                              <button
                                key={item.id}
                                aria-pressed={selected.id === item.id}
                                onClick={() => {
                                  resetFilters({
                                    source: "builtin",
                                    sort: filters.sort,
                                    family: item.family,
                                  });
                                  choose(item.id);
                                }}
                              >
                                <Thumbnail item={item} />
                                <span>
                                  {labelFor(item).variant}
                                  <small>
                                    {item.dimensions
                                      ? dimensionLabel(item)
                                      : t("library.dimensionsPending")}
                                  </small>
                                </span>
                              </button>
                            ))}
                          </div>
                        </section>
                      )}
                      <dl className="library-metadata">
                        <div>
                          <dt>{t("library.size")}</dt>
                          <dd>
                            {(info?.dimensions || selected.dimensions)
                              ?.map((n) => n.toFixed(2))
                              .join(" × ") || t("library.waiting")}
                            {(info || selected.dimensions) && " m"}
                          </dd>
                        </div>
                        <div>
                          <dt>{t("library.bytes")}</dt>
                          <dd>
                            {(info?.bytes ?? selected.size_bytes) == null
                              ? t("library.readAfter")
                              : fileSizeLabel(
                                  info?.bytes ?? selected.size_bytes,
                                )}
                          </dd>
                        </div>
                        <div>
                          <dt>{t("library.meshes")}</dt>
                          <dd>
                            {info
                              ? `${info.meshes} / ${info.triangles.toLocaleString(i18n.language)}`
                              : t("library.waiting")}
                          </dd>
                        </div>
                      </dl>
                      <div className="library-actions">
                        {selected.placeable && onPlace && (
                          <div className="library-placement">
                            {targetName ? (
                              <strong>
                                {t("library.placeIn", { name: targetName })}
                              </strong>
                            ) : (
                              <ProjectTargetSelect
                                jobs={jobs}
                                value={targetId}
                                currentId={currentJobId}
                                caption={t("library.target")}
                                label={t("library.placeTarget")}
                                disabled={placing}
                                onChange={setTargetId}
                              />
                            )}
                            <label>
                              {t("library.scale")}
                              <input
                                aria-label={t("library.assetScale")}
                                type="number"
                                min="10"
                                max="200"
                                value={scale}
                                disabled={placing}
                                onChange={(e) => setScale(e.target.value)}
                              />
                            </label>
                            <button
                              className="primary-button"
                              disabled={
                                placing ||
                                (!targetName &&
                                  !jobs.some(
                                    (j) =>
                                      j.id === targetId &&
                                      j.status === "succeeded",
                                  ))
                              }
                              onClick={place}
                            >
                              {placing
                                ? t("library.preparing")
                                : t("library.place")}
                            </button>
                            {placing && (
                              <div
                                className="asset-placement-feedback"
                                role="status"
                              >
                                {t("library.prepareHint")}
                                <i
                                  className="object-loading-rail"
                                  aria-hidden="true"
                                />
                              </div>
                            )}
                            {placeError && (
                              <p className="diy-error" role="alert">
                                {placeError}
                              </p>
                            )}
                            <small>
                              {selected.kind === "wall_television" ||
                              selected.placement_surface === "wall"
                                ? t("library.wallHint")
                                : selected.placement_surface === "countertop"
                                  ? t("library.surfaceHint")
                                  : t("library.floorHint")}
                            </small>
                          </div>
                        )}
                        <a
                          className="secondary-button"
                          href={selected.model_url}
                          download={selected.filename}
                        >
                          <Download size={14} />
                          {t("library.download")}
                        </a>
                        {selected.source === "diy" && onEditDiy && (
                          <button
                            className="primary-button"
                            disabled={opening || !selected.asset_id}
                            onClick={() =>
                              openAction(
                                () => onEditDiy(selected.asset_id),
                                "selection",
                              )
                            }
                          >
                            <Sparkles size={14} />
                            {t("library.edit")}
                          </button>
                        )}
                        {selected.source === "generated" && onOpenJob && (
                          <button
                            className="primary-button"
                            disabled={opening || !selected.job_id}
                            onClick={() =>
                              openAction(
                                () => onOpenJob(selected.job_id),
                                "selection",
                              )
                            }
                          >
                            <ArrowUpRight size={14} />
                            {opening
                              ? t("library.openingDesign")
                              : t("library.open")}
                          </button>
                        )}
                      </div>
                      <p className="library-note">
                        {openError && openOrigin === "selection" && (
                          <span role="alert">
                            {t("library.openError", { error: displayApiError(openError, t) })}
                            <br />
                          </span>
                        )}
                        {t("library.note")}
                      </p>
                    </>
                  )}
                </aside>
              </div>
            </>
          )}
        </div>
      </div>
    </section>
  );
}
