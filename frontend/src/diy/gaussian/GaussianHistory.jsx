import { useEffect, useState } from "react";
import { Box, Trash2 } from "lucide-react";
import Modal from "../../components/Modal.jsx";
import { listAssets } from "./storage.js";

const savedAt = new Intl.DateTimeFormat("zh-CN", {
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
});

export default function GaussianHistory({
  samples,
  currentId,
  busy,
  error,
  onOpen,
  onRemove,
  onClose,
}) {
  const [items, setItems] = useState(null);
  const [failed, setFailed] = useState(false);
  const [confirmId, setConfirmId] = useState(null);
  const [interacted, setInteracted] = useState(false);
  const working = Boolean(busy);
  useEffect(() => {
    // Other tabs can save models, and a generation may finish while open.
    let live = true;
    listAssets()
      .then((all) => {
        if (!live) return;
        setItems(all);
        setFailed(false);
      })
      .catch(() => {
        if (live) setFailed(true);
      });
    return () => {
      live = false;
    };
  }, [working]);

  function select(item) {
    setInteracted(true);
    setConfirmId(null);
    onOpen(item);
  }
  return (
    <Modal className="gs-history" title="历史记录" onClose={onClose} focusTitle>
      {failed ? (
        <p role="alert">无法读取历史记录，请检查此浏览器的存储权限。</p>
      ) : !items ? (
        <p role="status">正在读取历史记录…</p>
      ) : items.length === 0 ? (
        <p className="gs-history-empty">
          暂无作品。生成的模型和参考照片会自动保存在此浏览器。
        </p>
      ) : (
        <div className="gs-history-list">
          {items.map((item) => (
            <div key={item.id} className="gs-history-row">
              <button
                type="button"
                className="gs-item"
                aria-label={item.name}
                aria-current={item.id === currentId ? "true" : undefined}
                disabled={working}
                onClick={() => select(item)}
              >
                {item.thumbnail ? (
                  <img src={item.thumbnail} alt="" loading="lazy" />
                ) : (
                  <Box size={24} aria-hidden="true" />
                )}
                <span>
                  <strong title={item.name}>{item.name}</strong>
                  <small className="gs-history-meta">
                    <span>{savedAt.format(item.updated)}</span>
                    <span>{item.count.toLocaleString()} 个高斯</span>
                  </small>
                </span>
                {item.id === currentId && <small>当前</small>}
              </button>
              {confirmId === item.id ? (
                <div className="gs-remove">
                  <button type="button" onClick={() => setConfirmId(null)}>
                    取消
                  </button>
                  <button
                    type="button"
                    disabled={working}
                    onClick={() => {
                      setConfirmId(null);
                      setInteracted(true);
                      onRemove(item);
                    }}
                  >
                    确认移除
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  disabled={working}
                  aria-label={`移除 ${item.name}`}
                  title="从历史记录移除"
                  onClick={() => setConfirmId(item.id)}
                >
                  <Trash2 size={16} />
                </button>
              )}
            </div>
          ))}
        </div>
      )}
      {working && <p role="status">{busy}</p>}
      {interacted && error && (
        <p className="gs-error" role="alert">
          {error}
        </p>
      )}
      <div className="gs-demo">
        {samples.map((sample) => (
          <button
            key={sample.file}
            type="button"
            disabled={working}
            aria-label={`打开${sample.name}`}
            onClick={() => select(sample)}
          >
            {sample.name}
          </button>
        ))}
      </div>
    </Modal>
  );
}
