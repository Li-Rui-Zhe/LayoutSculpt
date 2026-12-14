import { lightNames } from "./geometry.js";
import LightGroupControls from "./LightGroupControls.jsx";

export default function LightFields({
  item,
  index,
  document,
  patch,
  renderNumber,
  setLibraryOpen,
  onCommit,
}) {
  return (
    <>
      <button
        className="secondary-button browse-lighting"
        onClick={() => setLibraryOpen("lighting")}
      >
        浏览灯具素材库
      </button>
      <div className="edit-number-grid">
        {renderNumber("发光点高度", "elevation", 0.3, 4.5)}
        {renderNumber("灯具亮度", "lumens", 0, 3000, "lm")}
      </div>
      <label className="edit-label">
        灯光色温
        <select
          aria-label="灯光色温"
          value={item.temperature}
          onChange={(e) => patch({ temperature: Number(e.target.value) })}
        >
          <option value={2700}>2700K 暖黄光</option>
          <option value={3000}>3000K 暖白光</option>
          <option value={4000}>4000K 自然光</option>
          <option value={6500}>6500K 冷白光</option>
        </select>
      </label>
      <label className="edit-label">
        灯具开关
        <select
          aria-label="灯具开关"
          value={item.enabled ? "on" : "off"}
          onChange={(e) => patch({ enabled: e.target.value === "on" })}
        >
          <option value="on">夜晚开启</option>
          <option value="off">关闭</option>
        </select>
      </label>
      <p className="field-note">
        白天关闭人工灯光；夜晚按已保存的开关、亮度和色温照明。
      </p>
      <details className="inspector-group">
        <summary>灯具信息</summary>
        <label className="edit-label">
          灯具名称
          <input
            aria-label="灯具名称"
            maxLength={60}
            value={item.name}
            onChange={(e) => patch({ name: e.target.value })}
          />
        </label>
        <label className="edit-label">
          灯具类型
          <select
            aria-label="灯具类型"
            value={item.kind}
            onChange={(e) => patch({ kind: e.target.value })}
          >
            {Object.entries(lightNames).map(([id, name]) => (
              <option key={id} value={id}>
                {name}
              </option>
            ))}
          </select>
        </label>
      </details>
      <LightGroupControls
        document={document}
        index={index}
        onCommit={onCommit}
      />
    </>
  );
}
