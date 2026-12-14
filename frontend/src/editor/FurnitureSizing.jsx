import { useState, useRef, useEffect } from "react";
import { api } from "../api.js";
import { dimensionStatus, furnitureSizeStatus } from "./dimensions.js";
import { furnitureNames } from "./geometry.js";

export default function FurnitureSizing({ item, document, onApply }) {
  const [source, setSource] = useState(
    item.size_reference?.source || "product",
  );
  const defaultName = furnitureNames[item.kind] || "我的家具";
  const [name, setName] = useState(item.name || "");
  const [size, setSize] = useState(
    [item.width, item.depth, item.height].map((n) =>
      String(Math.round(n * 1000) / 10),
    ),
  );
  const [message, setMessage] = useState(""),
    [busy, setBusy] = useState(false);
  const [applied, setApplied] = useState(null);
  const lock = useRef(false);
  useEffect(() => {
    setSource(item.size_reference?.source || "product");
  }, [item.edit_id, item.size_reference?.source]);
  useEffect(() => {
    setName(item.name || "");
    setSize(
      [item.width, item.depth, item.height].map((n) =>
        String(Math.round(n * 1000) / 10),
      ),
    );
  }, [item.name, item.width, item.depth, item.height]);
  const value = () => {
    const [width, depth, height] = size.map((n) =>
      n.trim() ? Number(n) / 100 : NaN,
    );
    if (
      ![width, depth, height].every(Number.isFinite) ||
      width < 0.1 ||
      width > 6 ||
      depth < 0.1 ||
      depth > 6 ||
      height < 0.02 ||
      height > 3
    )
      throw Error("请输入有效尺寸：宽、深 10～600 cm，高 2～300 cm。");
    if (!name.trim() && item.name) throw Error("请填写家具名称。");
    return {
      ...item,
      name: name.trim(),
      width,
      depth,
      height,
      size_reference: { source, width, depth, height },
    };
  };
  return (
    <details
      className="inspector-group furniture-sizing"
      onChange={() => {
        setMessage("");
        setApplied(null);
      }}
    >
      <summary>按商品尺寸试摆</summary>
      <p className="field-note">按实际尺寸试摆，家具外形沿用当前模型。</p>
      <p className="field-note">
        {furnitureSizeStatus(item)}。校准房屋不会改变家具尺寸。
      </p>
      {document && (
        <p className="field-note">
          房屋：{dimensionStatus(document.layout).label}。
        </p>
      )}
      <label className="edit-label">
        家具尺寸依据
        <select
          aria-label="家具尺寸依据"
          value={source}
          onChange={(e) => setSource(e.target.value)}
        >
          <option value="product">商品页面 / 规格表</option>
          <option value="measured">自己实测</option>
        </select>
      </label>
      <label className="edit-label">
        家具名称
        <input
          aria-label="试摆家具名称"
          value={name}
          placeholder={defaultName}
          maxLength={60}
          onChange={(e) => setName(e.target.value)}
        />
      </label>
      <div className="edit-number-grid">
        {["宽度", "进深", "高度"].map((label, i) => (
          <label className="edit-label" key={label}>
            {label}（cm）
            <input
              type="number"
              step="0.1"
              aria-label={`商品${label}`}
              value={size[i]}
              onChange={(e) =>
                setSize((v) => v.map((n, j) => (j === i ? e.target.value : n)))
              }
            />
          </label>
        ))}
      </div>
      <button
        type="button"
        className="primary-button"
        disabled={busy}
        onClick={() => {
          try {
            const next = value();
            const result = onApply(next);
            if (result !== true)
              throw Error(
                typeof result === "string" ? result : "当前无法应用尺寸",
              );
            setMessage("");
            setApplied(next.size_reference);
          } catch (e) {
            setMessage(e.message);
          }
        }}
      >
        应用尺寸试摆
      </button>
      <button
        type="button"
        className="secondary-button"
        disabled={busy}
        onClick={async () => {
          if (lock.current) return;
          lock.current = true;
          setBusy(true);
          setMessage("");
          setApplied(null);
          try {
            const preset = value();
            preset.name ||= defaultName;
            await api("/furniture-presets", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify(preset),
            });
            setMessage("已存到“我的家具”，可在其他户型中重复使用。");
          } catch (e) {
            setMessage(e.message);
          } finally {
            lock.current = false;
            setBusy(false);
          }
        }}
      >
        {busy ? "正在保存…" : "存到我的家具"}
      </button>
      {message && <p role="status">{message}</p>}
      {applied && item.size_reference?.source === applied.source &&
        ["width", "depth", "height"].every((key) => item[key] === applied[key]) && (
          <p role="status">尺寸已应用，可以拖动试摆或撤销。</p>
        )}
      <p className="field-note">
        下单前请实测摆放处净宽、净深和高度，并核对门洞、过道与柜门 /
        抽屉打开所需空间。模型无碰撞不代表现场一定放得下。
      </p>
    </details>
  );
}

export function MyFurniture({ onPlace }) {
  const [items, setItems] = useState([]),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  const request = useRef(null);
  useEffect(() => () => request.current?.abort(), []);
  const read = async () => {
    if (request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setBusy(true);
    try {
      const result = await api("/furniture-presets", {
        signal: controller.signal,
      });
      if (!controller.signal.aborted) {
        setItems(result.items);
        setError("");
      }
    } catch (e) {
      if (!controller.signal.aborted) setError(e.message);
    } finally {
      if (request.current === controller) {
        request.current = null;
        setBusy(false);
      }
    }
  };
  return (
    <details
      className="my-furniture"
      onToggle={(e) => {
        if (e.currentTarget.open) void read();
      }}
    >
      <summary>我的家具 · 真实尺寸试摆</summary>
      <p>选中家具，在右侧“按商品尺寸试摆”中保存。记录仅保存在本机。</p>
      <button type="button" disabled={busy} onClick={read}>
        {busy ? "正在读取…" : "刷新列表"}
      </button>
      {!busy && !items.length && <p>还没有保存家具。</p>}
      {items.map(({ id, item }) => (
        <div className="personal-furniture-item" key={id}>
          <strong>{item.name}</strong>
          <small>
            {[item.width, item.depth, item.height]
              .map((n) => Math.round(n * 1000) / 10)
              .join(" × ")}{" "}
            cm
          </small>
          <button
            type="button"
            disabled={busy}
            onClick={() => {
              try {
                onPlace(item);
                setError("");
              } catch (e) {
                setError(e.message);
              }
            }}
          >
            选择位置
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              try {
                await api(`/furniture-presets/${id}`, { method: "DELETE" });
                setItems((list) => list.filter((v) => v.id !== id));
              } catch (e) {
                setError(e.message);
              } finally {
                setBusy(false);
              }
            }}
          >
            移除记录
          </button>
        </div>
      ))}
      {error && <p role="alert">{error}</p>}
    </details>
  );
}
