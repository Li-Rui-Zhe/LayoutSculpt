import { searchKey } from "../text.js";
import { useTranslation } from "react-i18next";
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
  const { t } = useTranslation();
  const [search, setSearch] = useState("");
  const [archivedItems, setArchivedItems] = useState([]);
  const needle = searchKey(search);
  const filteredItems = items.filter((item) => searchKey(item.name).includes(needle));
  return (
    <>
      <div className="diy-templates">
        <h4>
          {t("diy.startWithATemplate")} <span>{t("diy.readyNow")}</span>
        </h4>
        <div>
          {[
            ["table", t("furnitureKinds.table"), Table2],
            ["cabinet", t("diy.entryCabinet"), PanelsTopLeft],
            ["chair", t("diy.diningChair"), Armchair],
            ["bed", t("diy.doubleBed"), BedDouble],
            ["sofa", t("furnitureKinds.sofa"), Sofa],
            ["desk", t("furnitureKinds.desk"), Table2],
            ["shelf", t("diy.bookshelf"), Library],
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
        <h3>{t("diy.myAssets")}</h3>
        <span>{items.length}</span>
      </div>
      <input
        type="search"
        aria-label={t("diy.searchDiyAssets")}
        placeholder={t("diy.searchSavedAssets")}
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
          {t("diy.savedFurnitureWillAppearHereFor")}
        </p>
      )}
      {!!items.length && !filteredItems.length && (
        <p>{t("diy.noMatchesTryAnotherName")}</p>
      )}
      <details
        onToggle={(e) => {
          if (e.currentTarget.open)
            api("/diy/assets?archived=true")
              .then((v) => setArchivedItems(v.items))
              .catch((e) => setError(e));
        }}
      >
        <summary>{t("diy.removedRestorable")}</summary>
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
              {t("renders.restore")}
            </button>
          </div>
        ))}
      </details>
    </>
  );
}
