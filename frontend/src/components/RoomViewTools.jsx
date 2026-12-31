import { useTranslation } from "react-i18next";
import { Footprints, Bookmark, History } from "lucide-react";

export function RoomViewTools({
  id,
  rooms,
  roomView,
  setRoomIsolated,
  savedCamera,
  setSavedCamera,
  loading,
  modelError,
  setNotice,
  viewer,
}) {
  const { t } = useTranslation();
  return (
    <div className="room-view-tools">
      <button
        className="tour-entry"
        title={t("tours.enterARoomAndWalkAround")}
        disabled={loading || !!modelError || !rooms.length}
        onClick={() => {
          if (viewer.current?.startTour(roomView)) {
            setRoomIsolated(false);
          } else
            setNotice({ localKey: "tours.noSuitableIndoorStartingPointCheck" });
        }}
      >
        <Footprints size={16} aria-hidden="true" />
        {t("tours.walkIndoors")}
      </button>

      <button
        disabled={loading || !!modelError}
        title={t("tours.saveThisCameraAngleForOne")}
        onClick={() => {
          const value = viewer.current?.cameraState();
          if (!value) {
            setNotice({ localKey: "tours.waitForThe3DScene" });
            return;
          }
          setSavedCamera(value);
          try {
            localStorage.setItem(`camera:${id}`, JSON.stringify(value));
            setNotice({ localKey: "tours.viewSavedSelectRestoreViewTo" });
          } catch {
            setNotice({ localKey: "tours.viewSavedForThisPageOnly" });
          }
        }}
      >
        <Bookmark size={15} aria-hidden="true" />
        {t("tours.saveView")}
      </button>
      <button
        hidden={!savedCamera}
        disabled={loading}
        onClick={() => viewer.current?.restoreCamera(savedCamera)}
      >
        <History size={15} aria-hidden="true" />
        {t("tours.restoreView")}
      </button>
    </div>
  );
}
