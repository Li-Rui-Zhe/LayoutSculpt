import { useTranslation } from "react-i18next";

export default function DeleteConfirmation({
  picking,
  selectedName,
  document,
  item,
  busy,
  confirmRemove,
}) {
  const {
    pendingDelete,
    deleteFurniture,
    setDeleteFurniture,
    setPendingDelete,
  } = picking;
  const { t } = useTranslation();
  return (
    <div className="edit-delete-confirm" role="alert">
      <div>
        <strong>{t("live.deleteSelection", { name: selectedName })}</strong>
        <p>
          {pendingDelete.type === "walls"
            ? t("live.alsoRemovesAttachedDoorsWindowsOr", {
                openings: document.layout.openings.filter(
                  (o) => o.wall_id === item?.id,
                ).length,
              })
            : pendingDelete.type === "rooms"
              ? t("live.deletesThisSpaceAndItsFloor", {
                  items: document.furniture.items.filter(
                    (f) => f.room_id === item?.id,
                  ).length,
                })
              : t("live.youCanUndoTheDeletion")}
        </p>
        {pendingDelete.type === "rooms" && (
          <label>
            <input
              type="checkbox"
              checked={deleteFurniture}
              onChange={(e) => setDeleteFurniture(e.target.checked)}
            />
            {t("live.deleteFurnitureInThisSpaceToo")}
          </label>
        )}
      </div>
      <button disabled={busy} onClick={confirmRemove}>
        {t("live.confirmDeletion")}
      </button>
      <button disabled={busy} onClick={() => setPendingDelete(null)}>
        {t("gaussian.cancel")}
      </button>
    </div>
  );
}
