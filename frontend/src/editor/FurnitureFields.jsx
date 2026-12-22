import { Sparkles } from "lucide-react";
import { showerKinds } from "./showerPlacement.js";
import { furnitureNames } from "./geometry.js";
import FurnitureReplacement from "./FurnitureReplacement.jsx";
import RotationControl from "./RotationControl.jsx";
import FurnitureExtras from "./FurnitureExtras.jsx";
import { whiteFurnitureCatalog } from "../../../shared/white-model/templates.js";

export default function FurnitureFields({
  item,
  index,
  document,
  patch,
  renderNumber,
  draft,
  setError,
  setDiyOpen,
  isScene,
  previewRotation,
  finishRotation,
  cancelRotation,
  rotate,
}) {
  const template = whiteFurnitureCatalog[item.white_template];
  const canReplace = !template || template.catalog.length > 0;
  return (
    <>
      {canReplace && (
        <FurnitureReplacement
          document={draft.document}
          index={index}
          onCommit={(next) => {
            draft.commit(next, false);
            setError("");
          }}
        />
      )}
      {template && (
        <p className="field-note">
          {canReplace
            ? "自动试配仅供预览。更换款式后，生成的新版模型会带上选定款式。"
            : "暂无对应款式，预览和导出均保留原造型。"}
        </p>
      )}
      {showerKinds.includes(item.kind) && (
        <label className="edit-label">
          淋浴形式
          <select
            aria-label="淋浴形式"
            value={item.kind}
            onChange={(e) =>
              patch({
                kind: e.target.value,
                name: furnitureNames[e.target.value],
                asset_id: null,
              })
            }
          >
            <option value="shower">独立淋浴房 · 带实体背板</option>
            <option value="shower_walk_in">步入式 · 单片玻璃隔断</option>
            <option value="shower_open">开放式 · 花洒与地漏</option>
          </select>
          <span className="field-note">
            步入式和开放式借用房间原有墙面，不新增房间。0°
            时花洒朝上方墙面、入口朝下方；旋转可调整方向。请避开窗户并预留至少
            0.55 米入口空间。
            开放式需结合实际防水、排水和挡水设计。切换形式保留位置与尺寸，并同步三维预览。
          </span>
        </label>
      )}
      {item.kind === "custom" && (
        <button
          className="diy-library-trigger"
          onClick={() =>
            setDiyOpen({
              mode: "edit",
              index,
            })
          }
        >
          <Sparkles size={14} />
          编辑 DIY 部件
        </button>
      )}
      <details className="inspector-group" open={isScene ? undefined : true}>
        <summary>旋转与朝向</summary>
        <RotationControl
          key={item.edit_id || index}
          onPreview={previewRotation}
          onFinish={finishRotation}
          onCancel={cancelRotation}
          scene={isScene}
          value={item.rotation}
          onChange={rotate}
        />
      </details>
      <details className="inspector-group">
        <summary>尺寸</summary>
        <div className="edit-number-grid">
          {renderNumber("家具宽度", "width", 0.1, 6)}
          {renderNumber("家具进深", "depth", 0.1, 6)}
          {renderNumber("家具高度", "height", 0.02, 3)}
        </div>
      </details>
      <details className="inspector-group">
        <summary>位置与离地高度</summary>
        <div className="edit-number-grid">
          {renderNumber("左右位置", "x", -60, 60)}
          {renderNumber("上下位置", "y", -60, 60)}
          {renderNumber(
            "底部离地高度",
            "elevation",
            0,
            Math.min(3, 4.5 - item.height),
          )}
        </div>
        <p className="field-note">
          坐标为家具中心，尺寸为旋转前的本体尺寸。跨空间移动后自动匹配能完整容纳家具的空间。
          {item.kind === "wall_television" &&
            "壁挂电视建议底部离地 1.05 米，可放在低电视柜上方；安装高度保存后反映在三维模型中。"}
        </p>
      </details>
      <FurnitureExtras
        document={document}
        item={item}
        onApply={patch}
        onParentChange={(id) => patch({ parent_furniture_id: id })}
      />
      <details className="edit-vertices">
        <summary>名称、类型与所属空间</summary>
        <label className="edit-label">
          家具名称
          <input
            aria-label="家具名称"
            value={item.name || ""}
            maxLength={60}
            placeholder={furnitureNames[item.kind]}
            onChange={(e) => patch({ name: e.target.value })}
          />
        </label>
        <label className="edit-label">
          家具类型
          <select
            aria-label="家具类型"
            disabled={item.kind === "custom" || !!item.asset_id}
            value={item.kind}
            onChange={(e) =>
              patch(
                item.white_template
                  ? {
                      kind: e.target.value,
                      white_template: null,
                      placement_surface: null,
                    }
                  : { kind: e.target.value },
              )
            }
          >
            {item.kind === "custom" && (
              <option value="custom">DIY 自定义素材</option>
            )}
            {item.kind === "model" && (
              <option value="model">
                {item.white_template ? "通用设备" : "GLB 素材"}
              </option>
            )}
            {Object.entries(furnitureNames)
              .filter(([id]) => !["custom", "model"].includes(id))
              .map(([id, name]) => (
                <option key={id} value={id}>
                  {name}
                </option>
              ))}
          </select>
        </label>
        <label className="edit-label">
          所属空间
          <select
            value={item.room_id}
            onChange={(e) => patch({ room_id: e.target.value })}
          >
            {document.layout.rooms.map((room) => (
              <option key={room.id} value={room.id}>
                {room.name}
              </option>
            ))}
          </select>
        </label>
      </details>
    </>
  );
}
