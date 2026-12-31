import { useTranslation } from "react-i18next";
import "./floorRoomTarget.css";

export default function FloorRoomTarget({ rooms, value, onChange, disabled }) {
  const { t } = useTranslation();
  const room = rooms.find((item) => item.id === value);
  return (
    <div className="floor-room-target">
      <label>
        <span>{t("editor.room")}</span>
        <select
          aria-label={t("editor.roomForFlooring")}
          value={room?.id || ""}
          disabled={disabled || !rooms.length}
          onChange={(event) => onChange(event.target.value)}
        >
          {!room && (
            <option value="">
              {rooms.length
                ? t("editor.chooseRoom")
                : t("editor.addASpaceFirst")}
            </option>
          )}
          {rooms.map((item, index) => (
            <option key={item.id} value={item.id}>
              {item.name || t("editor.spaceLabel", { number: index + 1 })}
              {item.floor_enabled === false ? " " + t("editor.noFlooring") : ""}
              {item.edit_hidden ? " " + t("editor.hidden") : ""}
            </option>
          ))}
        </select>
      </label>
      {room?.edit_hidden && <small>{t("editor.thisSpaceIsHidden")}</small>}
    </div>
  );
}
