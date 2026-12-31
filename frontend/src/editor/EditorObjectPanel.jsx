import { basicFurnitureKinds } from "./furnitureDefaults.js";
import { materialLabel } from "../materials/labels.js";
import { useTranslation } from "react-i18next";
import { useEffect, useRef } from "react";
import { MyFurniture } from "./FurnitureSizing.jsx";
import { Armchair, Plus, MousePointer2, Sparkles } from "lucide-react";
import SceneStructureForm from "./SceneStructureForm.jsx";
import ArchitecturePicker from "./ArchitecturePicker.jsx";
import { resolveMaterial } from "../materials/custom.js";
import {
  center,
  wallLength,
  furnitureNames,
  lightNames,
  objectEntries,
  searchEntries,
} from "./geometry.js";
import { labelFor } from "./editorObjects.js";

export function EditorObjectPanel({
  sidebarTab,
  setSidebarTab,
  isScene,
  cancelPlacement,
  draft,
  busy,
  furnitureKind,
  setFurnitureKind,
  lightKind,
  setLightKind,
  query,
  setQuery,
  navigation,
  document,
  addFurniture,
  toggleAboveCanvas,
  lightVisibilityToggle,
  duplicates,
  selection,
  openings,
  drawingTools,
  libraryTools,
}) {
  const { t, i18n } = useTranslation();
  const { tool, selected, item, active, select, locate, setMulti } = selection;
  const {
    pickingWall,
    setPickingWall,
    targetWallId,
    chooseOpeningWall,
    openingChoices,
    addOpening,
  } = openings;
  const { drawing, setDrawing, startDrawing, finishDrawing } = drawingTools;
  const {
    setLibraryOpen,
    setDiyOpen,
    startPlacement,
    beginArchitecturePlacement,
  } = libraryTools;
  const list = useRef(null);
  useEffect(() => {
    if (!selected || sidebarTab !== "objects") return;
    const container = list.current;
    const button = container?.querySelector(
      `[data-object="${selected.type}:${selected.index}"]`,
    );
    if (!button) return;
    const bounds = container.getBoundingClientRect();
    const row = button.getBoundingClientRect();
    if (row.top < bounds.top || row.bottom > bounds.bottom)
      container.scrollTop +=
        row.top - bounds.top - (bounds.height - row.height) / 2;
  }, [selected?.type, selected?.index, sidebarTab, query, isScene]);
  const entries = objectEntries(document, tool);
  const filteredEntries = searchEntries(entries, query, document.layout.rooms);
  const roomNames = new Map(document.layout.rooms.map((r) => [r.id, r.name]));
  return (
    <aside
      className="edit-library edit-properties"
      aria-label={t("editor.objectsAndPlacement")}
    >
      <div
        className="editor-sidebar-tabs"
        role="group"
        aria-label={t("editor.objectPanel")}
      >
        <button
          aria-pressed={sidebarTab === "objects"}
          onClick={() => setSidebarTab("objects")}
        >
          {t("editor.placed")} <small>{entries.length}</small>
        </button>
        <button
          aria-pressed={sidebarTab === "add"}
          onClick={() => setSidebarTab("add")}
        >
          <Plus size={14} />
          {t("editor.addLabel")}
        </button>
      </div>
      {!toggleAboveCanvas && lightVisibilityToggle}
      <fieldset disabled={busy || (!!drawing && !isScene)}>
        <div
          className="edit-section object-browser"
          hidden={sidebarTab !== "objects"}
        >
          <div className="section-heading">
            <h2>{t("editor.currentObject")}</h2>
            <MousePointer2 size={14} />
          </div>
          <label className="edit-label">
            <input
              type="search"
              aria-label={t("editor.findDesignObjects")}
              placeholder={
                tool === "furniture"
                  ? t("editor.searchFurnitureTypeOrSpace")
                  : t("editor.searchNameTypeOrId")
              }
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </label>
          <p className="field-note">
            {t("editor.found")} {filteredEntries.length} / {entries.length}{" "}
            {t("editor.objects")}
            {!isScene &&
              tool === "furniture" &&
              " " + t("editor.shiftClickToMultiSelect")}
          </p>
          <div
            ref={list}
            className="edit-object-list"
            aria-label={t("editor.designObjects")}
          >
            {filteredEntries.map(({ object, index, type }) => (
              <button
                key={`${type}:${object.edit_id || object.id || index}`}
                data-object={`${type}:${index}`}
                aria-pressed={active(type, index)}
                onClick={(e) => {
                  if (type === "furniture")
                    setMulti((v) =>
                      e.shiftKey
                        ? v.includes(index)
                          ? v.filter((i) => i !== index)
                          : [...v, index]
                        : [index],
                    );
                  select(type, index);
                }}
              >
                <span>{labelFor(object, type, index, duplicates)}</span>
                <small>
                  {type === "furniture"
                    ? roomNames.get(object.room_id)
                    : type === "walls"
                      ? materialLabel(
                          resolveMaterial(object.wall_material),
                          i18n.language,
                        )?.name || t("editor.baseFinish")
                      : type === "rooms"
                        ? materialLabel(
                            resolveMaterial(object.floor_material),
                            i18n.language,
                          )?.name || t("editor.baseFloor")
                        : t("editor.clickToEdit")}
                </small>
              </button>
            ))}
          </div>
          {tool === "furniture" &&
            document.furniture.items.some((f) => f.edit_hidden) && (
              <button
                type="button"
                onClick={() =>
                  draft.commit((next) => {
                    next.furniture.items.forEach(
                      (f) => (f.edit_hidden = false),
                    );
                    return next;
                  }, false)
                }
              >
                {t("editor.showHiddenFurniture")}
              </button>
            )}
          {query && !filteredEntries.length && (
            <p className="field-note">
              {t("editor.noMatchesChangeOrClearYour")}
            </p>
          )}
          {item && (
            <button
              className="text-button"
              onClick={() => locate(selected.type, selected.index)}
            >
              {t("editor.locateSelection")}
            </button>
          )}
          {!entries.length && (
            <p className="field-note">{t("editor.noObjectsOfThisTypeAdd")}</p>
          )}
        </div>
        <div
          className="edit-section object-adder"
          hidden={sidebarTab !== "add"}
        >
          <div className="section-heading">
            <h2>{t("editor.addObject")}</h2>
            <Plus size={14} />
          </div>
          {["walls", "openings", "passages"].includes(tool) && (
            <ArchitecturePicker
              tool={tool}
              onChoose={(presetId) =>
                beginArchitecturePlacement({
                  configuration: { preset_id: presetId },
                  placement: true,
                })
              }
            />
          )}
          {tool === "lights" && (
            <>
              <button
                className="secondary-button"
                onClick={() => setLibraryOpen("lighting")}
              >
                {t("editor.chooseFromLightingLibrary")}
              </button>
              <div className="add-furniture">
                <select
                  aria-label={t("editor.newLightType")}
                  value={lightKind}
                  onChange={(e) => setLightKind(e.target.value)}
                >
                  {Object.entries(lightNames).map(([id, name]) => (
                    <option key={id} value={id}>
                      {name}
                    </option>
                  ))}
                </select>
                <button
                  className="secondary-button"
                  onClick={() => {
                    beginArchitecturePlacement({
                      lightPreset: lightKind,
                    });
                  }}
                >
                  <Plus size={13} />
                  {t("editor.addLight")}
                </button>
              </div>
              <p className="field-note">
                {t("editor.generateTheLatest3DVersion")}
              </p>
            </>
          )}
          {tool === "furniture" && (
            <button
              className="diy-library-trigger"
              onClick={() => {
                cancelPlacement();
                setLibraryOpen(true);
              }}
            >
              <Armchair size={14} />
              {t("editor.addFromGlbLibrary")}
            </button>
          )}
          {tool === "furniture" && (
            <button
              className="diy-library-trigger"
              onClick={() => {
                cancelPlacement();
                setDiyOpen({ mode: "add" });
              }}
            >
              <Sparkles size={14} />
              {t("editor.diyLibrary")}
            </button>
          )}
          {tool === "furniture" && (
            <div className="add-furniture">
              <select
                aria-label={t("editor.newFurnitureType")}
                value={furnitureKind}
                onChange={(e) => setFurnitureKind(e.target.value)}
              >
                {basicFurnitureKinds.map((id) => (
                    <option key={id} value={id}>
                      {furnitureNames[id]}
                    </option>
                  ))}
              </select>
              <button className="secondary-button" onClick={addFurniture}>
                <Plus size={13} />
                {t("editor.choosePosition")}
              </button>
            </div>
          )}
          {tool === "furniture" && <MyFurniture onPlace={startPlacement} />}
          {tool === "walls" && (
            <button
              className="secondary-button full-width"
              onClick={() => startDrawing("walls")}
            >
              <Plus size={14} />
              {isScene ? t("editor.addWall") : t("editor.drawWall")}
            </button>
          )}
          {tool === "rooms" && (
            <>
              <button
                className="secondary-button full-width"
                onClick={() => startDrawing("rooms")}
              >
                <Plus size={14} />
                {isScene
                  ? t("editor.addSpaceFloor")
                  : t("editor.drawSpaceFloor")}
              </button>
              <p className="field-note">
                {isScene
                  ? t("editor.enterBoundaryCoordinatesToAddA")
                  : t("editor.clickCornersInAnEmptyArea")}
              </p>
            </>
          )}
          {isScene && drawing && (
            <SceneStructureForm
              key={drawing.type}
              type={drawing.type}
              origin={center(document.layout.outline)}
              onCreate={finishDrawing}
              onCancel={() => setDrawing(null)}
            />
          )}
          {["openings", "passages"].includes(tool) && (
            <>
              <label className="edit-label">
                {t("editor.addToWall")}
                <select
                  aria-label={t("editor.wallForOpening")}
                  value={targetWallId}
                  disabled={!document.layout.walls.length}
                  onChange={(e) => chooseOpeningWall(e.target.value)}
                >
                  {document.layout.walls.map((wall, index) => (
                    <option key={wall.id} value={wall.id}>
                      {labelFor(wall, "walls", index)} ·{" "}
                      {wallLength(wall).toFixed(2)} m
                    </option>
                  ))}
                </select>
              </label>
              <button
                className="secondary-button pick-opening-wall"
                aria-label={
                  isScene
                    ? t("editor.selectMountingWallIn3D")
                    : t("editor.selectMountingWallOnPlan")
                }
                aria-pressed={pickingWall}
                disabled={!document.layout.walls.length}
                onClick={() => {
                  setPickingWall((value) => !value);
                  navigation.setPanMode(false);
                }}
              >
                <MousePointer2 size={13} />
                {pickingWall
                  ? t("editor.cancelWallSelection")
                  : isScene
                    ? t("editor.pickWallIn3D")
                    : t("editor.pickWallOnPlan")}
              </button>
              <p className="field-note">
                {isScene
                  ? t("editor.chooseFromTheListOrEnable")
                  : pickingWall
                    ? t("editor.clickAWallLineGreenIndicates")
                    : t("editor.chooseFromTheListOrEnablePick")}
              </p>
              <div className="edit-opening-add">
                {Object.entries(openingChoices).map(([kind, name]) => (
                  <button
                    key={kind}
                    disabled={!document.layout.walls.length}
                    onClick={() => addOpening(kind)}
                  >
                    <Plus size={12} />
                    {name}
                  </button>
                ))}
              </div>
            </>
          )}
        </div>
      </fieldset>
    </aside>
  );
}
