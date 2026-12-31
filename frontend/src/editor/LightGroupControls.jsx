import { limitText } from "../text.js";
import { useTranslation } from "react-i18next";
import { useState } from "react";
import { contains } from "./geometry.js";

export default function LightGroupControls({ document, index, onCommit }) {
  const { t } = useTranslation();
  const [scope, setScope] = useState("group");
  const current = document.layout.lights[index];
  const room = document.layout.rooms.find((r) => contains(current, r.polygon));
  const matches = (l) =>
    scope === "all" ||
    (scope === "room"
      ? room && contains(l, room.polygon)
      : current.edit_group && l.edit_group === current.edit_group);
  const count = document.layout.lights.filter(
    (l) => matches(l) && !l.edit_locked,
  ).length;
  const apply = (values) =>
    onCommit((next) => {
      next.layout.lights.forEach((l) => {
        if (matches(l) && !l.edit_locked) Object.assign(l, values);
      });
      return next;
    }, false);
  return (
    <details className="edit-advanced">
      <summary>{t("furnishing.lightGroupsAndBulkSettings")}</summary>
      <label className="edit-label">
        {t("furnishing.groupName")}
        <input
          aria-label={t("furnishing.groupName")}
          value={current.edit_group || ""}
          placeholder={t("furnishing.exampleLivingRoomMainLights")}
          onChange={(e) =>
            onCommit((next) => {
              next.layout.lights[index].edit_group = limitText(e.target.value, 40) || null;
              return next;
            }, false)
          }
        />
      </label>
      <label className="edit-label">
        {t("furnishing.scope")}
        <select
          aria-label={t("furnishing.lightingEditScope")}
          value={scope}
          onChange={(e) => setScope(e.target.value)}
        >
          <option value="group">{t("furnishing.sameGroup")}</option>
          <option value="room" disabled={!room}>
            {t("furnishing.currentRoom")}
            {room ? ` · ${room.name}` : ""}
          </option>
          <option value="all">{t("furnishing.allLights")}</option>
        </select>
      </label>
      <p className="field-note">
        {t("furnishing.willUpdate")} {count}{" "}
        {t("furnishing.lightsLockedLightsAreSkippedSave")}
      </p>
      <div className="batch-toolbar">
        <button disabled={!count} onClick={() => apply({ enabled: true })}>
          {t("furnishing.turnGroupOn")}
        </button>
        <button disabled={!count} onClick={() => apply({ enabled: false })}>
          {t("furnishing.turnGroupOff")}
        </button>
        <button
          disabled={!count}
          onClick={() =>
            apply({ lumens: current.lumens, temperature: current.temperature })
          }
        >
          {t("furnishing.syncBrightnessAndColorTemperature")}
        </button>
      </div>
    </details>
  );
}
