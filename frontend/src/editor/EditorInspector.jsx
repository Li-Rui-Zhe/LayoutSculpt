import LightFields from "./LightFields.jsx";
import FurnitureFields from "./FurnitureFields.jsx";
import WallFields from "./WallFields.jsx";
import RoomFields from "./RoomFields.jsx";
import OpeningFields from "./OpeningFields.jsx";
import PresentationLayers from "./PresentationLayers.jsx";
import FurnitureAiEdit from "./FurnitureAiEdit.jsx";
import {
  Trash2,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  ArrowDown,
  Copy,
  LockKeyhole,
  UnlockKeyhole,
} from "lucide-react";
import LocalReview from "./LocalReview.jsx";
import { LiveParameterContext } from "./LiveParameterContext.js";
import FloorRoomTarget from "./FloorRoomTarget.jsx";
import NumberField from "./NumberField.jsx";
import OpeningComposer from "./OpeningComposer.jsx";
import { clone, round, polygonArea, openingNames } from "./geometry.js";
import { tools, objects, labelFor } from "./editorObjects.js";

export function EditorInspector({
  job,
  editorView,
  isScene,
  reviewing,
  draft,
  toggleLock,
  aiPreview,
  setAiPreview,
  busy,
  setError,
  sceneDrag,
  document,
  commitParameter,
  patchFields,
  remove,
  selectedName,
  selection,
  openings,
  placementTools,
  transform,
  drawingTools,
  surfaces,
  libraryTools,
}) {
  const { tool, selected, item, select, locate, locked } = selection;
  const {
    openingKind,
    setOpeningPreview,
    cancelOpening,
    targetWallId,
    openingChoices,
    openingSequence,
    openingAnchor,
    addOpening,
    commitOpening,
    setWallId,
  } = openings;
  const { placement } = placementTools;
  const {
    move,
    rotate,
    previewRotation,
    cancelRotation,
    finishRotation,
    step,
    setStep,
  } = transform;
  const { drawing } = drawingTools;
  const {
    wallSide,
    setWallSide,
    surfaceClipboard,
    setSurfaceClipboard,
    splitAxis,
    setSplitAxis,
    splitAt,
    setSplitAt,
  } = surfaces;
  const { setLibraryOpen, setDiyOpen, replaceArchitecture } = libraryTools;
  const renderNumber = (label, key, min, max, unit = "m") => (
    <NumberField
      key={key}
      label={label}
      value={item[key] ?? (key === "elevation" ? 0 : undefined)}
      min={min}
      max={max}
      unit={unit}
      onCommit={(value) => patchFields({ [key]: value })}
    />
  );
  const isLocked =
    !!selected && locked.includes(`${selected.type}:${selected.index}`);
  return (
    <LiveParameterContext.Provider value={isScene && !busy && !drawing}>
      <aside
        key={`${editorView}:${selected?.type}:${item?.edit_id || item?.id || selected?.index}`}
        className="edit-properties edit-inspector"
        aria-label="对象属性"
        tabIndex={-1}
      >
        <div className="inspector-heading">
          <div className="inspector-heading-top">
            <span>
              {tool === "rooms"
                ? "地板设置"
                : `${tools.find(([id]) => id === tool)?.[2] || "对象"}设置`}
            </span>
            {item && (
              <button
                type="button"
                className="inspector-lock"
                disabled={busy || !!drawing}
                aria-pressed={isLocked}
                aria-label={isLocked ? "解锁对象" : "锁定对象"}
                title={isLocked ? "解锁后可编辑" : "锁定，防止误操作"}
                onClick={toggleLock}
              >
                {isLocked ? (
                  <LockKeyhole size={14} />
                ) : (
                  <UnlockKeyhole size={14} />
                )}
              </button>
            )}
          </div>
          {tool === "rooms" ? (
            <>
              <FloorRoomTarget
                rooms={document.layout.rooms}
                value={selected?.type === "rooms" ? item?.id : ""}
                disabled={busy || !!drawing || !!placement}
                onChange={(id) => {
                  const index = document.layout.rooms.findIndex(
                    (room) => room.id === id,
                  );
                  if (index >= 0) select("rooms", index);
                }}
              />
              {selected?.type === "rooms" && item && (
                <small>
                  {polygonArea(item.polygon).toFixed(1)} ㎡ · 仅应用于此房间
                </small>
              )}
            </>
          ) : (
            <strong>
              {openingKind ? `新增${openingNames[openingKind]}` : selectedName}
            </strong>
          )}
        </div>
        <fieldset
          className="inspector-fields"
          disabled={busy || !!aiPreview || !!drawing || isLocked}
        >
          {openingKind && (
            <OpeningComposer
              key={`${openingKind}-${openingSequence}`}
              layout={document.layout}
              wallId={targetWallId}
              kind={openingKind}
              anchor={openingAnchor}
              onPreview={setOpeningPreview}
              onAdd={commitOpening}
              onCancel={cancelOpening}
            />
          )}
          {item && (
            <div
              className="edit-section"
              key={`${selected.type}-${selected.index}-${item.id || item.kind || ""}`}
            >
              {selected.type === "lights" && (
                <LightFields
                  item={item}
                  index={selected.index}
                  document={document}
                  patch={patchFields}
                  renderNumber={renderNumber}
                  setLibraryOpen={setLibraryOpen}
                  onCommit={draft.commit}
                />
              )}
              {selected.type === "furniture" && (
                <FurnitureFields
                  item={item}
                  index={selected.index}
                  document={document}
                  patch={patchFields}
                  renderNumber={renderNumber}
                  draft={draft}
                  setError={setError}
                  setDiyOpen={setDiyOpen}
                  isScene={isScene}
                  previewRotation={previewRotation}
                  finishRotation={finishRotation}
                  cancelRotation={cancelRotation}
                  rotate={rotate}
                />
              )}
              {selected.type === "walls" && (
                <WallFields
                  item={item}
                  index={selected.index}
                  document={document}
                  patch={patchFields}
                  renderNumber={renderNumber}
                  draft={draft}
                  replaceArchitecture={replaceArchitecture}
                  commitParameter={commitParameter}
                  setError={setError}
                  wallSide={wallSide}
                  setWallSide={setWallSide}
                  surfaceClipboard={surfaceClipboard}
                  setSurfaceClipboard={setSurfaceClipboard}
                  onCalibrate={(next) => {
                    if (busy || drawing || sceneDrag.current) return false;
                    draft.commit(next, false);
                    return true;
                  }}
                  addOpening={addOpening}
                />
              )}
              {selected.type === "rooms" && (
                <RoomFields
                  item={item}
                  index={selected.index}
                  document={document}
                  patch={patchFields}
                  draft={draft}
                  setLibraryOpen={setLibraryOpen}
                  surfaceClipboard={surfaceClipboard}
                  setSurfaceClipboard={setSurfaceClipboard}
                  splitAxis={splitAxis}
                  setSplitAxis={setSplitAxis}
                  splitAt={splitAt}
                  setSplitAt={setSplitAt}
                  setError={setError}
                />
              )}
              {selected.type === "openings" && (
                <OpeningFields
                  item={item}
                  document={document}
                  patch={patchFields}
                  renderNumber={renderNumber}
                  replaceArchitecture={replaceArchitecture}
                  openingChoices={openingChoices}
                  setWallId={setWallId}
                  labelFor={labelFor}
                />
              )}
              {selected.type !== "outline" && (
                <>
                  <details className="inspector-group">
                    <summary>精确微移</summary>
                    <label className="edit-label">
                      移动步长
                      <select
                        aria-label="精确微移步长"
                        value={step}
                        onChange={(e) => setStep(Number(e.target.value))}
                      >
                        <option value={0.1}>10 厘米</option>
                        <option value={0.05}>5 厘米</option>
                        <option value={0.01}>1 厘米</option>
                      </select>
                    </label>
                    <div className="nudge-pad">
                      <span>微移 {Math.round(step * 100)} cm</span>
                      <button
                        aria-label="向左微移"
                        onClick={() => move(-step, 0)}
                      >
                        <ArrowLeft size={14} />
                      </button>
                      <button
                        aria-label="向上微移"
                        onClick={() => move(0, -step)}
                      >
                        <ArrowUp size={14} />
                      </button>
                      <button
                        aria-label="向下微移"
                        onClick={() => move(0, step)}
                      >
                        <ArrowDown size={14} />
                      </button>
                      <button
                        aria-label="向右微移"
                        onClick={() => move(step, 0)}
                      >
                        <ArrowRight size={14} />
                      </button>
                    </div>
                  </details>
                  <div className="edit-delete-row">
                    {selected.type === "furniture" && (
                      <button
                        onClick={() => {
                          if (document.furniture.items.length >= 90) return;
                          const next = clone(document);
                          next.furniture.items.push({
                            ...item,
                            x: round(item.x + step),
                            y: round(item.y + step),
                          });
                          draft.commit(next);
                          select("furniture", next.furniture.items.length - 1);
                        }}
                      >
                        <Copy size={14} />
                        复制家具
                      </button>
                    )}
                    <button className="delete-object" onClick={remove}>
                      <Trash2 size={14} />
                      {selected.type === "walls"
                        ? "删除墙体及附着对象"
                        : selected.type === "rooms"
                          ? "删除空间及地板"
                          : "删除选中对象"}
                    </button>
                  </div>
                </>
              )}
            </div>
          )}
          {item && ["rooms", "walls"].includes(selected?.type) && (
            <LocalReview
              key={`${selected.type}:${item.id}`}
              job={job}
              document={draft.document}
              selected={selected}
              onApply={(next) => draft.commit(next, false)}
              onLocate={(type, id) => {
                const index = objects(document, type).findIndex(
                  (x) => x.id === id,
                );
                if (index >= 0) {
                  locate(type, index);
                } else {
                  setError("该对象已不存在，请重新检查当前设计。");
                }
              }}
            />
          )}
        </fieldset>
        {item && selected?.type === "furniture" && !reviewing && (
          <fieldset disabled={busy || !!drawing || item.edit_locked}>
            <FurnitureAiEdit
              key={item.edit_id}
              job={job}
              document={draft.document}
              item={item}
              onPreview={setAiPreview}
              onApply={commitParameter}
            />
          </fieldset>
        )}
        {!placement && (
          <PresentationLayers
            document={draft.document}
            disabled={busy || !!drawing || !!aiPreview}
            onChange={commitParameter}
          />
        )}
      </aside>
    </LiveParameterContext.Provider>
  );
}
