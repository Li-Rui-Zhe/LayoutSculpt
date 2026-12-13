import { wallLength } from "./geometry.js";
import ArchitecturePicker from "./ArchitecturePicker.jsx";
import NumberField from "./NumberField.jsx";

export default function OpeningFields({
  item,
  document,
  patch,
  renderNumber,
  replaceArchitecture,
  openingChoices,
  setWallId,
  labelFor,
}) {
  const wall = document.layout.walls.find((w) => w.id === item.wall_id);
  return (
    <>
      <ArchitecturePicker
        tool={item.kind === "passage" ? "passages" : "openings"}
        kind={item.kind}
        replace
        onChoose={replaceArchitecture}
      />
      {item.kind === "door" && (
        <>
          <label className="edit-label">
            门扇样式
            <select
              aria-label="门扇样式"
              value={item.door_style || "hinged"}
              onChange={(e) => patch({ door_style: e.target.value })}
            >
              <option value="hinged">单开平开门</option>
              <option value="double">双开平开门</option>
              <option value="sliding">双扇推拉门</option>
            </select>
          </label>
          <label className="edit-label">
            门扇材质
            <select
              aria-label="门扇材质"
              value={item.door_material || "wood"}
              onChange={(e) => patch({ door_material: e.target.value })}
            >
              <option value="wood">木门</option>
              <option value="glass">玻璃门</option>
            </select>
          </label>
        </>
      )}
      {item.kind === "window" && (
        <>
          <label className="edit-label">
            窗户样式
            <select
              aria-label="窗户样式"
              value={item.window_style || "fixed"}
              onChange={(e) => patch({ window_style: e.target.value })}
            >
              <option value="fixed">固定窗</option>
              <option value="casement">双扇平开窗</option>
              <option value="sliding">双扇推拉窗</option>
            </select>
          </label>
          <label className="edit-label">
            玻璃类型
            <select
              aria-label="玻璃类型"
              value={item.glass_type || "clear"}
              onChange={(e) => patch({ glass_type: e.target.value })}
            >
              <option value="clear">清透玻璃</option>
              <option value="frosted">磨砂玻璃</option>
            </select>
          </label>
        </>
      )}
      <label className="edit-label">
        类型
        <select
          value={item.kind}
          onChange={(e) =>
            patch(
              e.target.value === "window"
                ? { kind: "window" }
                : { kind: e.target.value, bottom: 0 },
            )
          }
        >
          {Object.entries(openingChoices).map(([id, name]) => (
            <option key={id} value={id}>
              {name}
            </option>
          ))}
        </select>
      </label>
      <label className="edit-label">
        所在墙体
        <select
          value={item.wall_id}
          onChange={(e) => {
            const wallId = e.target.value;
            if (patch({ wall_id: wallId, offset: 0 }) === true)
              setWallId(wallId);
          }}
        >
          {document.layout.walls.map((w, index) => (
            <option value={w.id} key={w.id}>
              {labelFor(w, "walls", index)}
            </option>
          ))}
        </select>
      </label>
      <div className="edit-number-grid">
        {renderNumber(
          "距墙起点",
          "offset",
          0,
          wall ? Math.max(0, wallLength(wall) - item.width) : 60,
        )}
        {renderNumber(
          "开口宽度",
          "width",
          0.1,
          wall ? Math.max(0.1, wallLength(wall) - item.offset) : 60,
        )}
        {renderNumber(
          "开口高度",
          "height",
          0.1,
          wall ? Math.max(0.1, wall.height - (item.bottom || 0)) : 4.5,
        )}
        {item.kind === "window" &&
          renderNumber(
            "窗台离地",
            "bottom",
            0,
            wall ? Math.max(0, wall.height - item.height) : 3,
          )}
      </div>
      {item.kind === "door" && (
        <details className="inspector-group">
          <summary>门扇与开启方式</summary>
          <label className="edit-label">
            门扇
            <select
              aria-label="门扇"
              value={item.door_leaf === false ? "off" : "on"}
              onChange={(e) => patch({ door_leaf: e.target.value === "on" })}
            >
              <option value="on">安装门扇</option>
              <option value="off">仅保留门洞</option>
            </select>
          </label>
          {item.door_leaf !== false && item.door_style === "sliding" && (
            <p className="field-note">
              推拉门沿轨道开启，不使用旋转角度。当前展示固定轨道造型，暂不支持拖动门扇开合。
            </p>
          )}
          {item.door_leaf !== false && item.door_style !== "sliding" && (
            <>
              {item.door_style !== "double" && (
                <label className="edit-label">
                  铰链位置
                  <select
                    aria-label="铰链位置"
                    value={item.hinge || "start"}
                    onChange={(e) => patch({ hinge: e.target.value })}
                  >
                    <option value="start">靠墙起点侧</option>
                    <option value="end">靠墙终点侧</option>
                  </select>
                </label>
              )}
              <label className="edit-label">
                开启方向
                <select
                  aria-label="开启方向"
                  value={item.swing || "left"}
                  onChange={(e) => patch({ swing: e.target.value })}
                >
                  <option value="left">逆时针</option>
                  <option value="right">顺时针</option>
                </select>
              </label>
              <NumberField
                label="开启角度"
                min={0}
                max={110}
                unit="°"
                value={item.angle ?? 90}
                onCommit={(v) => patch({ angle: v })}
              />
            </>
          )}
        </details>
      )}
      <p className="field-note">
        {item.kind === "passage"
          ? "开放通道只开洞，不安装窗框或门扇。"
          : "门窗会跟随所在墙体一起移动。"}
      </p>
    </>
  );
}
