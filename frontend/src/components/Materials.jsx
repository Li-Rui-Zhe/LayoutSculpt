import { useTranslation } from "react-i18next";
import { RotateCcw } from "lucide-react";
import { materials, materialCategories } from "../catalog.js";
import MaterialSample from "./MaterialSample.jsx";
import { resolveMaterial } from "../materials/custom.js";
import { materialLabel } from "../materials/labels.js";
export function Swatch({ material, selected, onSelect }) {
  const { t, i18n } = useTranslation();
  const label = materialLabel(material, i18n.language);
  return (
    <button
      className={`swatch ${selected ? "active" : ""}`}
      title={`${label.name} · ${label.sub}`}
      aria-label={t("finishes.apply", { name: label.name })}
      aria-pressed={selected}
      onClick={() => onSelect(material)}
    >
      <MaterialSample material={material} className="chip" />
      <span className="label">{label.name}</span>
      <small>{`${label.family} · ${label.finish}`}</small>
    </button>
  );
}
export function MaterialDock({
  state,
  onSelect,
  onCategory,
  rooms = [],
  onRoom,
  onSaveFloors,
}) {
  const { t, i18n } = useTranslation();
  const categories = { walls: t("finishes.walls"), floor: t("finishes.floor") };
  const ids = materialCategories[state.category] || [];
  const roomId = rooms.some((r) => r.id === state.floorTarget)
    ? state.floorTarget
    : "all";
  const selected =
    state.category === "floor" && roomId !== "all"
      ? Object.hasOwn(state.roomFloors || {}, roomId)
        ? state.roomFloors[roomId]
        : state.selected.floor
      : state.selected[state.category];
  const chosen = materialLabel(resolveMaterial(selected), i18n.language);
  return (
    <section className="material-dock glass">
      <div className="dock-head">
        <div className="tabs" role="tablist">
          {Object.entries(categories).map(([id, name]) => (
            <button
              key={id}
              role="tab"
              className={state.category === id ? "active" : ""}
              aria-selected={state.category === id}
              onClick={() => onCategory(id)}
            >
              {name}
            </button>
          ))}
        </div>
        <button
          className="restore-material"
          disabled={
            !selected &&
            !(
              state.category === "floor" &&
              roomId === "all" &&
              Object.keys(state.roomFloors || {}).length
            )
          }
          onClick={() => onSelect({ id: null }, state.category)}
        >
          <RotateCcw size={11} />
          {t("finishes.reset")}
        </button>
      </div>
      {state.category === "floor" && (
        <label className="floor-room-picker">
          {t("finishes.area")}
          <select
            aria-label={t("finishes.area")}
            value={roomId}
            onChange={(e) => onRoom?.(e.target.value)}
          >
            <option value="all">{t("finishes.all")}</option>
            {rooms.map((room) => (
              <option key={room.id} value={room.id}>
                {room.name}
              </option>
            ))}
          </select>
          <small>
            {roomId === "all"
              ? t("finishes.chooseRoom")
              : t("finishes.onlyRoom")}
          </small>
        </label>
      )}
      <div className="material-guide">
        <strong>
          {state.category === "walls"
            ? t("finishes.wallsGuide")
            : t("finishes.floorGuide")}
        </strong>
        <p>
          {state.category === "walls"
            ? t("finishes.wallsTip")
            : t("finishes.floorTip")}
        </p>
      </div>
      <div id="dock-materials">
        {ids
          .map((id) => materials.find((m) => m.id === id))
          .map((m) => (
            <Swatch
              key={m.id}
              material={m}
              selected={selected === m.id}
              onSelect={(m) => onSelect(m, state.category)}
            />
          ))}
      </div>
      <div className="material-current" aria-live="polite">
        <span>{t("finishes.current")}</span>
        <strong>{chosen?.name || t("finishes.original")}</strong>
        <p>
          {chosen?.usage || (chosen ? t("finishes.keep") : t("finishes.click"))}
        </p>
      </div>
      {onSaveFloors && (
        <button className="secondary-button floor-save" onClick={onSaveFloors}>
          {t("finishes.saveToDesign")}
        </button>
      )}
    </section>
  );
}
