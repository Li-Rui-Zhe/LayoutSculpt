import { useTranslation } from "react-i18next";
import { useState } from "react";

export default function SurfaceTransfer({
  document,
  type,
  index,
  side = "both",
  onCommit,
  clipboard,
  onCopy,
}) {
  const { t } = useTranslation();
  const [scope, setScope] = useState("selected");
  const source = document.layout[type][index];
  const read = (item) =>
    type === "rooms"
      ? item.floor_material
      : side === "both"
        ? item.wall_material
        : item[`material_${side}`] || item.wall_material;
  const apply = () =>
    onCommit((next) => {
      const current = read(source);
      next.layout[type].forEach((item, i) => {
        if (
          item.edit_locked ||
          (scope === "selected" && i !== index) ||
          (scope === "matching" && read(item) !== current)
        )
          return;
        if (type === "rooms") item.floor_material = clipboard.value;
        else if (side === "both") {
          item.wall_material = clipboard.value;
          item.material_left = null;
          item.material_right = null;
        } else item[`material_${side}`] = clipboard.value;
      });
      return next;
    }, false);
  return (
    <details className="surface-transfer">
      <summary>{t("structure.copyApplyFinishes")}</summary>
      <p className="field-note">{t("structure.sampleTheSourceThenSelectA")}</p>
      <button
        type="button"
        onClick={() => onCopy({ value: read(source) || null })}
      >
        {t("structure.sampleCurrentFinish")}
      </button>
      {clipboard && (
        <small role="status">
          {t("structure.sampledSelectATargetAndPaste")}
        </small>
      )}
      <label className="edit-label">
        {t("diy.applyTo")}
        <select
          value={scope}
          onChange={(e) => setScope(e.target.value)}
          aria-label={t("structure.batchFinishScope")}
        >
          <option value="selected">{t("structure.currentObjectOnly")}</option>
          <option value="matching">
            {t("structure.sameBaseFinishAsCurrentObject")}
          </option>
          <option value="all">
            {type === "rooms"
              ? t("structure.allRoomFloors")
              : t("structure.allWallSides")}
          </option>
        </select>
      </label>
      <button type="button" disabled={!clipboard} onClick={apply}>
        {t("structure.pasteFinish")}
      </button>
    </details>
  );
}
