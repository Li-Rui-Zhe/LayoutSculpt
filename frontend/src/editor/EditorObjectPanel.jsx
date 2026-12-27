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
    <aside className="edit-library edit-properties" aria-label="对象库与添加">
      <div className="editor-sidebar-tabs" role="group" aria-label="对象面板">
        <button
          aria-pressed={sidebarTab === "objects"}
          onClick={() => setSidebarTab("objects")}
        >
          已放置 <small>{entries.length}</small>
        </button>
        <button
          aria-pressed={sidebarTab === "add"}
          onClick={() => setSidebarTab("add")}
        >
          <Plus size={14} />
          添加
        </button>
      </div>
      {!toggleAboveCanvas && lightVisibilityToggle}
      <fieldset disabled={busy || (!!drawing && !isScene)}>
        <div
          className="edit-section object-browser"
          hidden={sidebarTab !== "objects"}
        >
          <div className="section-heading">
            <h2>当前对象</h2>
            <MousePointer2 size={14} />
          </div>
          <label className="edit-label">
            <input
              type="search"
              aria-label="查询设计对象"
              placeholder={
                tool === "furniture"
                  ? "搜索家具名称、类型或所属空间"
                  : "搜索名称、类型或编号"
              }
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </label>
          <p className="field-note">
            找到 {filteredEntries.length} / {entries.length} 个对象
            {!isScene && tool === "furniture" && " · Shift 点击多选"}
          </p>
          <div
            ref={list}
            className="edit-object-list"
            aria-label="设计对象列表"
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
                      ? resolveMaterial(object.wall_material)?.name ||
                        "基础饰面"
                      : type === "rooms"
                        ? resolveMaterial(object.floor_material)?.name ||
                          "基础地板"
                        : "点击编辑"}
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
                显示隐藏家具
              </button>
            )}
          {query && !filteredEntries.length && (
            <p className="field-note">没有匹配的对象，修改关键词或清空搜索。</p>
          )}
          {item && (
            <button
              className="text-button"
              onClick={() => locate(selected.type, selected.index)}
            >
              定位选中对象
            </button>
          )}
          {!entries.length && (
            <p className="field-note">当前没有此类对象，请添加新对象。</p>
          )}
        </div>
        <div
          className="edit-section object-adder"
          hidden={sidebarTab !== "add"}
        >
          <div className="section-heading">
            <h2>添加对象</h2>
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
                从灯具素材库选择
              </button>
              <div className="add-furniture">
                <select
                  aria-label="新增灯具类型"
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
                  添加灯具
                </button>
              </div>
              <p className="field-note">
                生成最新三维效果后，可在设计预览查看灯光效果。最多 12
                盏灯，可单独开关。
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
              <Armchair size={14} />从 GLB 素材库添加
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
              DIY 素材库
            </button>
          )}
          {tool === "furniture" && (
            <div className="add-furniture">
              <select
                aria-label="新增家具类型"
                value={furnitureKind}
                onChange={(e) => setFurnitureKind(e.target.value)}
              >
                {Object.entries(furnitureNames)
                  .filter(([id]) => !["custom", "model"].includes(id))
                  .map(([id, name]) => (
                    <option key={id} value={id}>
                      {name}
                    </option>
                  ))}
              </select>
              <button className="secondary-button" onClick={addFurniture}>
                <Plus size={13} />
                选择位置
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
              {isScene ? "添加墙体" : "绘制新墙体"}
            </button>
          )}
          {tool === "rooms" && (
            <>
              <button
                className="secondary-button full-width"
                onClick={() => startDrawing("rooms")}
              >
                <Plus size={14} />
                {isScene ? "添加空间 / 地板" : "绘制新空间 / 地板"}
              </button>
              <p className="field-note">
                {isScene
                  ? "输入空间边界坐标后添加，新增空间不能与已有空间重叠。"
                  : "在空白区域依次点击角点，轮廓自动适配新增空间。已有空间占满时，可先拆分空间或删除原空间再重画。"}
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
                添加到墙体
                <select
                  aria-label="添加开口的墙体"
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
                  isScene ? "在三维中选择安装墙体" : "在图上选择安装墙体"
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
                  ? "取消选墙"
                  : isScene
                    ? "在三维中选墙"
                    : "在图上选墙"}
              </button>
              <p className="field-note">
                {isScene
                  ? "可从列表选择安装墙体，或开启选墙后点击三维墙面。"
                  : pickingWall
                    ? "点击目标墙线，绿色高亮表示安装墙体。"
                    : "可从列表选择，或开启「在图上选墙」后点击墙线。"}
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
