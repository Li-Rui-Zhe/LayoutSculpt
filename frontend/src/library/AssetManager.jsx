import { useState } from "react";
import { Settings2 } from "lucide-react";
import Modal from "../components/Modal.jsx";
import { api } from "../api.js";
import { loadCustomTextures } from "../materials/customTextures.js";
import { fileSizeLabel } from "./catalogFilters.js";

export default function AssetManager({ onChange }) {
  const [open, setOpen] = useState(false);
  const [data, setData] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [query, setQuery] = useState("");
  const [editing, setEditing] = useState(null);
  const [name, setName] = useState("");
  const cacheBytes = data?.usage.find((group) => group.name === "AI 结果缓存")?.bytes ?? 0;
  const matches = data?.items.filter((item) =>
    `${item.name} ${item.kind}`
      .toLowerCase()
      .includes(query.trim().toLowerCase()),
  );
  const run = async (action) => {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      if (action) {
        await action();
        await loadCustomTextures(true);
        onChange();
      }
      setData(await api("/library/manage"));
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };
  const change = (id, fields) =>
    run(async () => {
      await api("/library/manage", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id, ...fields }),
      });
      setEditing(null);
    });
  return (
    <>
      <button
        className="secondary-button"
        aria-haspopup="dialog"
        onClick={() => {
          setOpen(true);
          void run();
        }}
      >
        <Settings2 size={14} />
        素材管理
      </button>
      {open && (
        <Modal
          className="workspace-help asset-manager"
          title="本机素材与空间"
          onClose={() => {
            setEditing(null);
            setQuery("");
            setOpen(false);
          }}
        >
          <p>
            归档会从选材目录中隐藏素材，已有方案仍可正常显示；可随时恢复。DIY
            家具请在创作页管理。
          </p>
          {error && (
            <p role="alert" className="form-error">
              {error}
            </p>
          )}
          {busy && <p role="status">正在处理…</p>}
          {data && (
            <>
              <div className="storage-usage">
                {data.usage.map((g) => (
                  <span key={g.name}>
                    {g.name} · {fileSizeLabel(g.bytes)} · {g.files} 个文件
                  </span>
                ))}
              </div>
              <button
                className="secondary-button"
                disabled={busy || !cacheBytes}
                onClick={() =>
                  run(() => api("/maintenance/cache", { method: "POST" }))
                }
              >
                清理可重建的 AI 缓存（{fileSizeLabel(cacheBytes)}）
              </button>
              <p>
                清理范围仅限可重新生成的 AI 结果缓存。方案、素材和草稿会保留。
              </p>
              <input
                type="search"
                aria-label="搜索可管理素材"
                placeholder="搜索导入家具或墙地面材质"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
              <div className="managed-assets">
                {matches.map((i) => (
                  <div key={i.id}>
                    <span>
                      {i.kind} · {i.name} {i.archived ? "（已归档）" : ""}
                    </span>
                    {editing === i.id ? (
                      <form
                        onSubmit={(e) => {
                          e.preventDefault();
                          change(i.id, { name });
                        }}
                      >
                        <input
                          aria-label="素材新名称"
                          value={name}
                          maxLength={60}
                          onChange={(e) => setName(e.target.value)}
                        />
                        <button type="submit" disabled={busy || !name.trim()}>
                          保存名称
                        </button>
                        <button type="button" onClick={() => setEditing(null)}>
                          取消
                        </button>
                      </form>
                    ) : (
                      <button
                        disabled={busy}
                        onClick={() => {
                          setEditing(i.id);
                          setName(i.name);
                        }}
                      >
                        重命名
                      </button>
                    )}
                    {editing !== i.id && (
                      <button
                        disabled={busy}
                        onClick={() => change(i.id, { archived: !i.archived })}
                      >
                        {i.archived ? "恢复" : "归档"}
                      </button>
                    )}
                  </div>
                ))}
              </div>
              {!matches.length && (
                <p role="status">
                  {data.items.length
                    ? "没有匹配的素材，请更换关键词。"
                    : "尚无导入家具或自定义墙地面素材。"}
                </p>
              )}
            </>
          )}
        </Modal>
      )}
    </>
  );
}
