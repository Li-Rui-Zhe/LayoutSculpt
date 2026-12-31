import { limitText } from "../text.js";
import { roomUse } from "../roomUse.js";
import { useTranslation } from "react-i18next";
import { balconyNames } from "./balcony.js";
import { floorFinishes, roomNames, splitRoom } from "./geometry.js";
import SurfaceFinishPicker from "./SurfaceFinishPicker.jsx";
import NumberField from "./NumberField.jsx";
import FloorTiling from "./FloorTiling.jsx";
import SurfaceTransfer from "./SurfaceTransfer.jsx";
import PolygonFields from "./PolygonFields.jsx";

export default function RoomFields({
  item,
  index,
  document,
  patch,
  draft,
  setLibraryOpen,
  surfaceClipboard,
  setSurfaceClipboard,
  splitAxis,
  setSplitAxis,
  splitAt,
  setSplitAt,
  setError,
}) {
  const { t } = useTranslation();
  return (
    <>
      {item.kind === "balcony" && (
        <label className="edit-label">
          {t("structure.balconyStyle")}
          <select
            aria-label={t("structure.balconyStyle")}
            value={item.balcony_type || "unknown"}
            onChange={(e) => patch({ balcony_type: e.target.value })}
          >
            {Object.entries(balconyNames).map(([id, name]) => (
              <option key={id} value={id}>
                {name}
              </option>
            ))}
          </select>
        </label>
      )}
      <label className="inspector-switch">
        {t("structure.installFlooring")}
        <input
          type="checkbox"
          role="switch"
          aria-label={t("structure.flooring")}
          checked={item.floor_enabled !== false}
          onChange={(e) => patch({ floor_enabled: e.target.checked })}
        />
      </label>
      <SurfaceFinishPicker
        category="floor"
        onBrowse={() => setLibraryOpen("materials")}
        value={item.floor_material}
        disabled={item.floor_enabled === false}
        onChange={(id) => patch({ floor_material: id })}
      />
      <details className="inspector-group">
        <summary>{t("structure.layingSettings")}</summary>
        <div className="edit-number-grid">
          <NumberField
            label={t("structure.patternDirection")}
            value={item.floor_rotation || 0}
            min={-180}
            max={180}
            unit="°"
            onCommit={(v) => patch({ floor_rotation: v })}
          />
          <NumberField
            label={t("structure.textureScale")}
            value={item.floor_scale || 1}
            min={0.1}
            max={10}

            unit={t("surfaces.factor")}
            onCommit={(v) => patch({ floor_scale: v })}
          />
        </div>
        <FloorTiling
          room={item}
          onChange={(key, value) => patch({ [key]: value })}
        />
        <label className="edit-label">
          {t("editor.baseFinish")}
          <select
            aria-label={t("structure.floorMaterial")}
            value={
              item.floor_material ? "selected" : item.floor_finish || "default"
            }
            disabled={item.floor_enabled === false}
            onChange={(e) =>
              patch({ floor_finish: e.target.value, floor_material: null })
            }
          >
            {item.floor_material && (
              <option value="selected" disabled>
                {t("structure.useSelectedMaterial")}
              </option>
            )}
            {Object.entries(floorFinishes).map(([id, name]) => (
              <option key={id} value={id}>
                {name}
              </option>
            ))}
          </select>
        </label>
      </details>
      <SurfaceTransfer
        document={document}
        type="rooms"
        index={index}
        clipboard={surfaceClipboard?.type === "rooms" ? surfaceClipboard : null}
        onCopy={(value) => setSurfaceClipboard({ ...value, type: "rooms" })}
        onCommit={draft.commit}
      />
      <details className="inspector-group">
        <summary>{t("structure.spaceAndBoundary")}</summary>
        <label className="edit-label">
          {t("structure.spaceName")}
          <input
            aria-label={t("structure.spaceName")}
            value={item.name}
            onChange={(e) => patch({ name: limitText(e.target.value, 60) })}
          />
        </label>
        <label className="edit-label">
          {t("structure.roomUse")}
          <select
            value={roomUse(document.layout, item)}
            onChange={(e) => patch({ kind: e.target.value })}
          >
            {Object.entries(roomNames).map(([id, name]) => (
              <option key={id} value={id}>
                {name}
              </option>
            ))}
          </select>
        </label>
        <PolygonFields
          points={item.polygon}
          onChange={(points) => patch({ polygon: points })}
        />
        <details className="edit-vertices">
          <summary>{t("structure.splitSpace")}</summary>
          <p className="field-note">
            {t("structure.splitByCoordinateAndReassignFurniture")}
          </p>
          <label className="edit-label">
            {t("structure.splitDirection")}
            <select
              aria-label={t("structure.splitDirection")}
              value={splitAxis}
              onChange={(e) => setSplitAxis(e.target.value)}
            >
              <option value="x">{t("structure.leftRightX")}</option>
              <option value="y">{t("structure.topBottomY")}</option>
            </select>
          </label>
          <NumberField
            label={t("structure.splitCoordinate")}
            value={splitAt}
            onCommit={setSplitAt}
          />
          <button
            className="secondary-button full-width"
            onClick={() => {
              try {
                const next = splitRoom(
                  draft.document,
                  index,
                  splitAxis,
                  splitAt,
                  `room_${crypto.randomUUID().slice(0, 12)}`,
                );
                draft.commit(next);
                setError("");
              } catch (e) {
                setError(e);
              }
            }}
          >
            {t("structure.splitIntoTwoSpaces")}
          </button>
        </details>
      </details>
    </>
  );
}
