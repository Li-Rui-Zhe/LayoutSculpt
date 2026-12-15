import { useState } from "react";
import {
  Armchair,
  Box,
  Table2,
  PanelsTopLeft,
  BedDouble,
  Sofa,
  Library,
} from "lucide-react";
import { api } from "../api.js";
import { labels } from "./diyRequests.js";

export function DiyLibrary({
  items,
  asset,
  setError,
  busy,
  generating,
  refresh,
  act,
  open,
  startTemplate,
}) {
  const [search, setSearch] = useState("");
  const [archivedItems, setArchivedItems] = useState([]);
  const filteredItems = items.filter((i) => i.name.includes(search.trim()));
  return (
    <>
      <div className="diy-templates">
        <h4>
          从模板开始 <span>无需等待</span>
        </h4>
        <div>
          {[
            ["table", "餐桌", Table2],
            ["cabinet", "玄关柜", PanelsTopLeft],
            ["chair", "餐椅", Armchair],
            ["bed", "双人床", BedDouble],
            ["sofa", "沙发", Sofa],
            ["desk", "书桌", Table2],
            ["shelf", "书架", Library],
          ].map(([id, title, Icon]) => (
            <button
              key={id}
              disabled={busy || generating}
              onClick={() => startTemplate(id)}
            >
              <Icon size={22} />
              <span>{title}</span>
            </button>
          ))}
        </div>
      </div>
      <div className="diy-personal-heading">
        <h3>我的素材</h3>
        <span>{items.length}</span>
      </div>
      <input
        type="search"
        aria-label="搜索 DIY 素材"
        placeholder="搜索已保存的素材"
        value={search}
        onChange={(e) => setSearch(e.target.value)}
      />
      <div className="diy-assets">
        {filteredItems.map((i) => (
          <button
            key={i.id}
            disabled={busy}
            aria-pressed={asset?.id === i.id}
            onClick={() => open(i)}
          >
            <strong>{i.name}</strong>
            <small>
              {labels[i.id === asset?.id ? asset.status : i.status]}{" "}
              {i.dimensions?.map((n) => n.toFixed(2)).join(" × ")}
              {i.dimensions ? " m" : ""}
            </small>
          </button>
        ))}
      </div>
      {!items.length && (
        <p className="diy-library-empty">
          <Box size={20} />
          保存后的家具会出现在这里，随时继续创作。
        </p>
      )}
      {!!items.length && !filteredItems.length && (
        <p>没有匹配的素材，试试其他名称。</p>
      )}
      <details
        onToggle={(e) => {
          if (e.currentTarget.open)
            api("/diy/assets?archived=true")
              .then((v) => setArchivedItems(v.items))
              .catch((e) => setError(e.message));
        }}
      >
        <summary>已移出素材 · 可恢复</summary>
        {archivedItems.map((i) => (
          <div key={i.id}>
            <span>{i.name}</span>
            <button
              disabled={busy}
              onClick={() =>
                act(async () => {
                  await api(`/diy/assets/${i.id}/restore`, {
                    method: "POST",
                  });
                  setArchivedItems((v) => v.filter((a) => a.id !== i.id));
                  await refresh();
                })
              }
            >
              恢复
            </button>
          </div>
        ))}
      </details>
    </>
  );
}
