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
  return (
    <>
      {item.kind === "balcony" && (
        <label className="edit-label">
          阳台形式
          <select
            aria-label="阳台形式"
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
        铺设地板
        <input
          type="checkbox"
          role="switch"
          aria-label="地板铺设"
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
        <summary>铺贴设置</summary>
        <div className="edit-number-grid">
          <NumberField
            label="铺贴方向"
            value={item.floor_rotation || 0}
            min={-180}
            max={180}
            unit="°"
            onCommit={(v) => patch({ floor_rotation: v })}
          />
          <NumberField
            label="纹理比例"
            value={item.floor_scale || 1}
            min={0.1}
            max={10}

            unit="倍"
            onCommit={(v) => patch({ floor_scale: v })}
          />
        </div>
        <FloorTiling
          room={item}
          onChange={(key, value) => patch({ [key]: value })}
        />
        <label className="edit-label">
          基础饰面
          <select
            aria-label="地板材质"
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
                使用已选材质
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
        <summary>空间与边界</summary>
        <label className="edit-label">
          空间名称
          <input
            aria-label="空间名称"
            value={item.name}
            maxLength={60}
            onChange={(e) => patch({ name: e.target.value })}
          />
        </label>
        <label className="edit-label">
          空间用途
          <select
            value={item.kind}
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
          <summary>拆分空间</summary>
          <p className="field-note">
            按坐标切成两个空间，家具自动归属。拆分不添加墙体。
          </p>
          <label className="edit-label">
            拆分方向
            <select
              aria-label="拆分方向"
              value={splitAxis}
              onChange={(e) => setSplitAxis(e.target.value)}
            >
              <option value="x">左右拆分（X 坐标）</option>
              <option value="y">上下拆分（Y 坐标）</option>
            </select>
          </label>
          <NumberField label="拆分坐标" value={splitAt} onCommit={setSplitAt} />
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
                setError(e.message);
              }
            }}
          >
            拆分为两个空间
          </button>
        </details>
      </details>
    </>
  );
}
