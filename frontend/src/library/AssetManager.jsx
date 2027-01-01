import { displayApiError } from "../apiErrors.js";
import { limitText, searchKey } from "../text.js";
import { useTranslation } from "react-i18next";
import { useState } from "react";
import { Settings2 } from "lucide-react";
import Modal from "../components/Modal.jsx";
import { api } from "../api.js";
import { loadCustomTextures } from "../materials/customTextures.js";
import storageLabels from "../i18n/storage.json";
import { fileSizeLabel } from "./catalogFilters.js";

export default function AssetManager({ onChange }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [data, setData] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [query, setQuery] = useState("");
  const [editing, setEditing] = useState(null);
  const [name, setName] = useState("");
  const cacheBytes =
    data?.usage.find((group) => group.code === "ai_cache")?.bytes ?? 0;
  const needle = searchKey(query);
  const matches = data?.items.filter((item) =>
    searchKey(
      [item.name, ...Object.values(storageLabels[item.kind_code] || {})].join(" "),
    ).includes(needle),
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
      setError(e);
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
        {t("storage.manage")}
      </button>
      {open && (
        <Modal
          className="workspace-help asset-manager"
          title={t("storage.title")}
          onClose={() => {
            setEditing(null);
            setQuery("");
            setOpen(false);
          }}
        >
          <p>{t("storage.tip")}</p>
          {error && (
            <p role="alert" className="form-error">
              {displayApiError(error, t)}
            </p>
          )}
          {busy && <p role="status">{t("storage.working")}</p>}
          {data && (
            <>
              <div className="storage-usage">
                {data.usage.map((g) => (
                  <span key={g.code}>
                    {t("storage." + g.code, { defaultValue: g.name })} ·{" "}
                    {fileSizeLabel(g.bytes)} ·{" "}
                    {t("storage.files", { count: g.files })}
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
                {t("storage.clean", { size: fileSizeLabel(cacheBytes) })}
              </button>
              <p>{t("storage.cleanNote")}</p>
              <input
                type="search"
                aria-label={t("storage.searchManaged")}
                placeholder={t("storage.searchHint")}
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
              <div className="managed-assets">
                {matches.map((i) => (
                  <div key={i.id}>
                    <span>
                      {t("storage." + i.kind_code, { defaultValue: i.kind })} ·{" "}
                      {i.name} {i.archived ? t("storage.archived") : ""}
                    </span>
                    {editing === i.id ? (
                      <form
                        onSubmit={(e) => {
                          e.preventDefault();
                          change(i.id, { name });
                        }}
                      >
                        <input
                          aria-label={t("storage.newName")}
                          value={name}
                          onChange={(e) => setName(limitText(e.target.value, 60))}
                        />
                        <button type="submit" disabled={busy || !name.trim()}>
                          {t("storage.save")}
                        </button>
                        <button type="button" onClick={() => setEditing(null)}>
                          {t("storage.cancel")}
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
                        {t("storage.rename")}
                      </button>
                    )}
                    {editing !== i.id && (
                      <button
                        disabled={busy}
                        onClick={() => change(i.id, { archived: !i.archived })}
                      >
                        {i.archived
                          ? t("storage.restore")
                          : t("storage.archive")}
                      </button>
                    )}
                  </div>
                ))}
              </div>
              {!matches.length && (
                <p role="status">
                  {data.items.length ? t("storage.none") : t("storage.empty")}
                </p>
              )}
            </>
          )}
        </Modal>
      )}
    </>
  );
}
