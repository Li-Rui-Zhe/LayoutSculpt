import { useTranslation } from "react-i18next";
import { useEffect, useState } from "react";
import { Box, Trash2 } from "lucide-react";
import Modal from "../../components/Modal.jsx";
import { listAssets } from "./storage.js";

export default function GaussianHistory({
  sample,
  currentId,
  busy,
  error,
  onOpen,
  onRemove,
  onClose,
}) {
  const { t, i18n } = useTranslation();
  const savedAt = new Intl.DateTimeFormat(i18n.language, {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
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
    <Modal
      className="gs-history"
      title={t("gaussian.history")}
      onClose={onClose}
      focusTitle
    >
      {failed ? (
        <p role="alert">{t("gaussian.cannotReadHistoryCheckBrowserStorage")}</p>
      ) : !items ? (
        <p role="status">{t("gaussian.loadingHistory")}</p>
      ) : items.length === 0 ? (
        <p className="gs-history-empty">
          {t("gaussian.noDesignsYetGeneratedModelsAnd")}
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
                    <span>
                      {item.count.toLocaleString(i18n.language)}{" "}
                      {t("gaussian.splats")}
                    </span>
                  </small>
                </span>
                {item.id === currentId && (
                  <small>{t("versions.current")}</small>
                )}
              </button>
              {confirmId === item.id ? (
                <div className="gs-remove">
                  <button type="button" onClick={() => setConfirmId(null)}>
                    {t("gaussian.cancel")}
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
                    {t("gaussian.confirmRemoval")}
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  disabled={working}
                  aria-label={t("gaussian.remove", { name: item.name })}
                  title={t("gaussian.removeFromHistory")}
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
        <button type="button" disabled={working} onClick={() => select(sample)}>
          {t("gaussian.openSample", { name: sample.name })}
        </button>
      </div>
    </Modal>
  );
}
