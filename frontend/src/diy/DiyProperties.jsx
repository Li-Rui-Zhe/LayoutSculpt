import {
  Plus,
  Trash2,
  Copy,
  Undo2,
  Redo2,
  MousePointer2,
  SlidersHorizontal,
  Palette,
} from "lucide-react";
import NumberField from "../editor/NumberField.jsx";
import ColorDesigner from "./ColorDesigner.jsx";
import PartTree from "./PartTree.jsx";
import GroupTransform from "./GroupTransform.jsx";
import { categories, shapes, materialPresets } from "./design.js";

export function DiyProperties({
  versions,
  asset,
  history,
  baseline,
  partId,
  setPartId,
  setError,
  setNotice,
  busy,
  partSearch,
  setPartSearch,
  design,
  part,
  generating,
  commit,
  undo,
  redo,
  patchPart,
  inputValid,
  guard,
  addPart,
}) {
  const partNumber = (label, key, min, max, unit = "m") => (
    <NumberField
      key={key}
      label={label}
      value={part[key]}
      min={min}
      max={max}
      unit={unit}
      onCommit={(value) => patchPart(key, value)}
    />
  );
  return (
    <aside className="diy-properties" aria-label="家具部件属性">
      <div className="creative-panel-heading">
        <SlidersHorizontal size={16} />
        <h3>设计属性</h3>
      </div>
      {design && (
        <details className="diy-finish-panel">
          <summary>
            <Palette size={15} />
            材质与饰面
          </summary>
          <ColorDesigner
            key={`${asset?.id || "draft"}:${baseline}`}
            design={design}
            partId={partId}
            disabled={busy || generating}
            onCommit={commit}
          />
        </details>
      )}
      {design && <h3 className="diy-detail-heading">部件与尺寸</h3>}
      {!!versions.length && (
        <label>
          历史版本
          <select
            aria-label="恢复 DIY 历史版本"
            value=""
            onChange={(e) => {
              const v = versions.find(
                (v) => String(v.revision) === e.target.value,
              );
              if (v)
                guard(() => {
                  commit(v.design);
                  setNotice("已恢复历史造型为当前草稿，保存后生成新修订。");
                });
            }}
          >
            <option value="">选择历史版本恢复</option>
            {versions.map((v) => (
              <option key={v.revision} value={v.revision}>
                修订 {v.revision} ·{" "}
                {new Date(v.created_at).toLocaleString("zh-CN")}
              </option>
            ))}
          </select>
        </label>
      )}
      {!design ? (
        <div className="diy-inspector-empty">
          <div className="diy-inspector-symbol">
            <SlidersHorizontal size={26} strokeWidth={1.4} />
          </div>
          <h4>让细节，恰到好处</h4>
          <p>创建设计后，在这里完善每一处细节。</p>
          <ol>
            <li>
              <MousePointer2 size={17} />
              <div>
                <strong>选中一个部件</strong>
                <span>在三维画面中直接点选</span>
              </div>
            </li>
            <li>
              <SlidersHorizontal size={17} />
              <div>
                <strong>调整造型与尺寸</strong>
                <span>移动、旋转，找到合适的比例</span>
              </div>
            </li>
            <li>
              <Palette size={17} />
              <div>
                <strong>搭配喜欢的材质</strong>
                <span>木材、布艺与金属，自由组合</span>
              </div>
            </li>
          </ol>
        </div>
      ) : (
        <fieldset disabled={busy || generating}>
          <label>
            素材名称
            <input
              aria-label="DIY 素材名称"
              value={design.name}
              maxLength={60}
              onChange={(e) => commit((d) => ({ ...d, name: e.target.value }))}
            />
          </label>
          <label>
            素材分类
            <select
              value={design.category}
              onChange={(e) =>
                commit((d) => ({ ...d, category: e.target.value }))
              }
            >
              {Object.entries(categories).map(([v, n]) => (
                <option key={v} value={v}>
                  {n}
                </option>
              ))}
            </select>
          </label>
          {design.category === "wall_panel" && (
            <p>
              此素材是背景墙或屏风等装饰构件。建筑墙与门窗请在人工设计的墙体工具中调整。
            </p>
          )}
          <div className="diy-part-toolbar">
            <h4>部件 {design.parts.length}/48</h4>
            <button
              aria-label="添加 DIY 部件"
              disabled={design.parts.length >= 48}
              onClick={addPart}
            >
              <Plus size={16} />
            </button>
            <button
              aria-label="撤销 DIY 修改"
              disabled={!history.past.length}
              onClick={undo}
            >
              <Undo2 size={16} />
            </button>
            <button
              aria-label="重做 DIY 修改"
              disabled={!history.future.length}
              onClick={redo}
            >
              <Redo2 size={16} />
            </button>
          </div>
          <input
            type="search"
            aria-label="搜索部件"
            placeholder="搜索柜门、把手、桌腿…"
            value={partSearch}
            onChange={(e) => setPartSearch(e.target.value)}
          />
          <PartTree
            parts={design.parts}
            query={partSearch}
            selected={partId}
            onSelect={(id) => {
              if (inputValid()) setPartId(id);
            }}
          />
          {part && (
            <div key={part.id} className="diy-part-fields">
              <label>
                <input
                  type="checkbox"
                  checked={!!part.edit_locked}
                  onChange={(e) => patchPart("edit_locked", e.target.checked)}
                />
                锁定部件
              </label>
              <label>
                <input
                  type="checkbox"
                  checked={!!part.edit_hidden}
                  onChange={(e) => patchPart("edit_hidden", e.target.checked)}
                />
                编辑时隐藏（导出保留）
              </label>
              <label>
                部件名称
                <input
                  aria-label="DIY 部件名称"
                  maxLength={60}
                  value={part.name}
                  onChange={(e) => patchPart("name", e.target.value)}
                />
              </label>
              <details>
                <summary>高级：部件分组与联动</summary>
                <label>
                  分组路径
                  <input
                    aria-label="部件分组路径"
                    maxLength={120}
                    placeholder="例如：椅子/支撑"
                    value={part.edit_group || ""}
                    onChange={(e) => patchPart("edit_group", e.target.value)}
                  />
                </label>
                {part.edit_group && (
                  <GroupTransform
                    design={design}
                    group={part.edit_group}
                    onCommit={commit}
                    onError={setError}
                  />
                )}
              </details>
              <label>
                部件形状
                <select
                  aria-label="DIY 部件形状"
                  value={part.shape}
                  onChange={(e) => patchPart("shape", e.target.value)}
                >
                  {Object.entries(shapes).map(([v, n]) => (
                    <option key={v} value={v}>
                      {n}
                    </option>
                  ))}
                </select>
              </label>
              <div className="edit-number-grid">
                {partNumber("部件宽度", "width", 0.01, 6)}
                {partNumber("部件进深", "depth", 0.01, 6)}
                {partNumber("部件高度", "height", 0.01, 3)}
              </div>
              <details>
                <summary>精调：位置、朝向与质感</summary>
                <div className="edit-number-grid">
                  {partNumber("左右位置 X", "x", -6, 6)}
                  {partNumber("前后位置 Y", "y", -6, 6)}
                  {partNumber("底部离地 Z", "z", 0, 3)}
                  {partNumber("部件朝向", "rotation", -360, 360, "°")}
                  {partNumber("粗糙度", "roughness", 0, 1, "")}
                  {partNumber("金属感", "metallic", 0, 1, "")}
                </div>
              </details>
              <div className="diy-materials">
                <button
                  disabled={part.edit_locked}
                  onClick={() =>
                    commit((d) => {
                      const p = d.parts.find((p) => p.id === partId);
                      p.x = -p.x;
                      p.rotation = -p.rotation;
                      return d;
                    })
                  }
                >
                  左右镜像
                </button>
                <button
                  disabled={part.edit_locked || design.parts.length > 46}
                  onClick={() =>
                    commit((d) => {
                      const p = d.parts.find((p) => p.id === partId);
                      for (let i = 1; i <= 2; i++)
                        d.parts.push({
                          ...p,
                          id: crypto.randomUUID(),
                          name: `${p.name} ${i + 1}`,
                          x: p.x + (p.width + 0.03) * i,
                        });
                      return d;
                    })
                  }
                >
                  横向阵列 ×3
                </button>
              </div>
              <p>材质预设（颜色与质感）</p>
              <div className="diy-materials" aria-label="部件材质预设">
                {materialPresets.map(({ name, ...material }) => (
                  <button
                    key={name}
                    title={name}
                    disabled={part.edit_locked}
                    aria-label={`应用${name}材质`}
                    onClick={() =>
                      commit((d) => {
                        Object.assign(
                          d.parts.find((p) => p.id === partId),
                          material,
                        );
                        return d;
                      })
                    }
                  >
                    <i style={{ background: material.color }} />
                    {name}
                  </button>
                ))}
              </div>
              <div className="diy-part-actions">
                <button
                  disabled={design.parts.length >= 48}
                  onClick={() => {
                    const p = {
                      ...structuredClone(part),
                      id: crypto.randomUUID(),
                      name: `${part.name.slice(0, 55)} 副本`,
                    };
                    commit((d) => {
                      d.parts.push(p);
                      return d;
                    });
                    setPartId(p.id);
                  }}
                >
                  <Copy size={13} />
                  复制部件
                </button>
                <button
                  disabled={part.edit_locked || design.parts.length <= 1}
                  onClick={() => {
                    commit((d) => ({
                      ...d,
                      parts: d.parts.filter((p) => p.id !== part.id),
                    }));
                    setPartId(
                      design.parts.find((p) => p.id !== part.id)?.id || "",
                    );
                  }}
                >
                  <Trash2 size={13} />
                  删除部件
                </button>
              </div>
            </div>
          )}
          <p>
            尺寸为部件本体尺寸；底部自动落地，组合居中。整体尺寸随部件变化，放入户型后还能整体缩放、移动和旋转。
          </p>
        </fieldset>
      )}
    </aside>
  );
}
