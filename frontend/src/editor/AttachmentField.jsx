import { furnitureName } from "../library/furnitureName.js";
import { useTranslation } from "react-i18next";
import { parentOptions } from "./attachments.js";

export default function AttachmentField({ document, item, onChange }) {
  const { t } = useTranslation();
  return (
    <label className="edit-label">
      {t("editor.followFurniture")}
      <select
        aria-label={t("editor.followsFurniture", {
          name: furnitureName(item) || t("editor.currentObject"),
        })}
        value={item.parent_furniture_id || ""}
        onChange={(e) => onChange(e.target.value || null)}
      >
        <option value="">{t("editor.freestanding")}</option>
        {parentOptions(document, item).map((parent) => (
          <option key={parent.edit_id} value={parent.edit_id}>
            {furnitureName(parent) || parent.kind} ·{" "}
            {document.layout.rooms.find((r) => r.id === parent.room_id)?.name ||
              ""}
          </option>
        ))}
      </select>
      <small>{t("editor.linkingKeepsTheCurrentPositionThe")}</small>
    </label>
  );
}
