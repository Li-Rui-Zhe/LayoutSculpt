import { Plus } from "lucide-react";
import { boundaryNames, changeBoundary, isGlassBoundary } from "./balcony.js";
import { moveWall, wallFinishes, wallLength } from "./geometry.js";
import { wallSides } from "./designTools.js";
import ArchitecturePicker from "./ArchitecturePicker.jsx";
import NumberField from "./NumberField.jsx";
import SurfaceFinishPicker from "./SurfaceFinishPicker.jsx";
import SurfaceTransfer from "./SurfaceTransfer.jsx";
import DimensionCalibration from "./DimensionCalibration.jsx";
import WallElevation from "./WallElevation.jsx";

export default function WallFields({
  item,
  index,
  document,
  patch,
  renderNumber,
  draft,
  replaceArchitecture,
  commitParameter,
  setError,
  wallSide,
  setWallSide,
  surfaceClipboard,
  setSurfaceClipboard,
  onCalibrate,
  addOpening,
}) {
  const sides = wallSides(item, document.layout.rooms);
  const changeWallPoint = (endpoint, axis, value) =>
    commitParameter(
      moveWall(
        draft.document,
        index,
        axis === "x" ? value - item[endpoint].x : 0,
        axis === "y" ? value - item[endpoint].y : 0,
        endpoint,
      ),
    );
  return (
    <>
      <ArchitecturePicker tool="walls" replace onChoose={replaceArchitecture} />
      <label className="edit-label">
        围护形式
        <select
          aria-label="围护形式"
          value={item.boundary_type || "wall"}
          onChange={(e) => {
            try {
              commitParameter(changeBoundary(document, index, e.target.value));
            } catch (error) {
              setError(error.message);
            }
          }}
        >
          {Object.entries(boundaryNames).map(([id, name]) => (
            <option key={id} value={id}>
              {name}
            </option>
          ))}
        </select>
      </label>
      {item.boundary_type !== "wall" && item.boundary_type && (
        <p className="field-note">
          围护总高 {item.height.toFixed(2)} m。
          {item.boundary_type === "glazing"
            ? "封窗总高与下方实体基座可分别调整。"
            : "低栏板初始按 1.10 m 展示，可在尺寸中按实际修改。"}
          室内分隔墙与侧面实墙需逐段核对。
        </p>
      )}
      {isGlassBoundary(item) && (
        <NumberField
          label="玻璃基座高度"
          value={item.sill_height || 0}
          min={0}
          max={Math.max(0, item.height - 0.05)}
          unit="m"
          onCommit={(value) => patch({ sill_height: value })}
        />
      )}
      <label className="edit-label">
        装修哪一侧
        <select
          aria-label="墙面装修侧"
          value={wallSide}
          onChange={(e) => setWallSide(e.target.value)}
        >
          <option value="both">整段墙体 · 两侧统一</option>
          <option value="left">A 面 · {sides[0]?.room}</option>
          <option value="right">B 面 · {sides[1]?.room}</option>
        </select>
      </label>
      <SurfaceFinishPicker
        category="walls"
        disabled={isGlassBoundary(item) && !(item.sill_height > 0)}
        hint={
          isGlassBoundary(item)
            ? "饰面只用于玻璃下方的实体基座，玻璃保持通透。"
            : wallSide === "both"
              ? "统一此墙两侧材质，并清除两侧单独设置。"
              : `仅修改 ${wallSide === "left" ? "A" : "B"} 面，另一侧保持原样。`
        }
        value={
          wallSide === "both"
            ? item.wall_material
            : item[`material_${wallSide}`] || item.wall_material
        }
        onChange={(id) =>
          patch(
            wallSide === "both"
              ? { wall_material: id, material_left: null, material_right: null }
              : { [`material_${wallSide}`]: id },
          )
        }
      />
      <SurfaceTransfer
        document={document}
        type="walls"
        index={index}
        side={wallSide}
        clipboard={surfaceClipboard?.type === "walls" ? surfaceClipboard : null}
        onCopy={(value) => setSurfaceClipboard({ ...value, type: "walls" })}
        onCommit={draft.commit}
      />
      <details className="inspector-group">
        <summary>墙体尺寸与位置</summary>
        <label className="edit-label">
          墙体类型
          <select
            aria-label="墙体类型"
            value={item.exterior ? "exterior" : "interior"}
            onChange={(e) => patch({ exterior: e.target.value === "exterior" })}
          >
            <option value="interior">隔墙</option>
            <option value="exterior">外墙</option>
          </select>
        </label>
        <div className="edit-number-grid">
          {renderNumber("墙体厚度", "thickness", 0.06, 0.6)}
          {renderNumber("墙体高度", "height", 0.3, 4.5)}
          <small>
            可单独调整矮墙、阳台栏板高度；防护高度请按实际建筑核对。
          </small>
          {["start", "end"].flatMap((key) =>
            ["x", "y"].map((axis) => (
              <NumberField
                key={key + axis}
                label={`${key === "start" ? "起点" : "终点"} ${axis.toUpperCase()}`}
                value={item[key][axis]}
                onCommit={(value) => changeWallPoint(key, axis, value)}
              />
            )),
          )}
        </div>
        <p className="field-note">
          墙长 {wallLength(item).toFixed(2)} m · 拖动墙线会联动相连边界
        </p>
      </details>
      <details className="inspector-group">
        <summary>结构与校准</summary>
        <label>
          <input
            type="checkbox"
            checked={!!item.load_bearing}
            onChange={(e) => patch({ load_bearing: e.target.checked })}
          />{" "}
          已核实为承重墙
        </label>
        {item.load_bearing && (
          <p className="workspace-note">
            已标记承重结构，改动前需专业人员核实。
          </p>
        )}
        <DimensionCalibration
          key={item.id}
          document={document}
          wall={item}
          onApply={onCalibrate}
        />
        <label className="edit-label">
          基础墙面饰面
          <select
            value={item.finish || "default"}
            aria-label="基础墙面饰面"
            onChange={(e) =>
              patch({ finish: e.target.value, wall_material: null })
            }
          >
            {Object.entries(wallFinishes).map(([id, name]) => (
              <option key={id} value={id}>
                {name}
              </option>
            ))}
          </select>
        </label>
      </details>
      <WallElevation
        wall={item}
        openings={document.layout.openings}
        onChange={(regions) => patch({ finish_regions: regions })}
      />
      <p className="field-note">
        附着对象：门窗在「门窗」页管理，开放通道在「通道」页管理。
      </p>
      <div className="edit-opening-add">
        {Object.entries({
          door: "添加门",
          window: "添加窗户",
        }).map(([kind, name]) => (
          <button
            key={kind}
            disabled={!document.layout.walls.length}
            onClick={() => addOpening(kind, item.id)}
          >
            <Plus size={12} />
            {name}
          </button>
        ))}
      </div>
    </>
  );
}
