import { useTranslation } from "react-i18next";
import { useState } from "react";
import FurnitureSizing from "./FurnitureSizing.jsx";
import AttachmentField from "./AttachmentField.jsx";

export default function FurnitureExtras({
  document,
  item,
  onApply,
  onParentChange,
}) {
  const { t } = useTranslation();
  const [attachmentsOpen, setAttachmentsOpen] = useState(false);
  return (
    <>
      <FurnitureSizing item={item} document={document} onApply={onApply} />
      <details
        className="inspector-group"
        onToggle={(event) => setAttachmentsOpen(event.currentTarget.open)}
      >
        <summary>{t("furnishing.linkedFurniture")}</summary>
        {attachmentsOpen && (
          <AttachmentField
            document={document}
            item={item}
            onChange={onParentChange}
          />
        )}
      </details>
    </>
  );
}
