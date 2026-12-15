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
  return (
    <div className="room-view-tools">
      <button
        className="tour-entry"
        title="进入房间，从室内视角自由走动"
        disabled={loading || !!modelError || !rooms.length}
        onClick={() => {
          if (viewer.current?.startTour(roomView)) {
            setRoomIsolated(false);
          } else
            setNotice(
              "这个模型暂未找到合适的室内落脚位置。请确认有房间边界，并为家具之间留出空间；仍可使用鸟瞰查看。",
            );
        }}
      >
        <Footprints size={16} aria-hidden="true" />
        室内行走
      </button>

      <button
        disabled={loading || !!modelError}
        title="记住当前视角，稍后可一键恢复"
        onClick={() => {
          const value = viewer.current?.cameraState();
          if (!value) {
            setNotice("三维场景尚未就绪，请加载完成后再保存镜头。");
            return;
          }
          setSavedCamera(value);
          try {
            localStorage.setItem(`camera:${id}`, JSON.stringify(value));
            setNotice("镜头已保存，可点击“恢复镜头”返回当前视角。");
          } catch {
            setNotice(
              "镜头已保留在当前页面；浏览器存储不可用，关闭页面后不会保留。",
            );
          }
        }}
      >
        <Bookmark size={15} aria-hidden="true" />
        保存镜头
      </button>
      <button
        hidden={!savedCamera}
        disabled={loading}
        onClick={() => viewer.current?.restoreCamera(savedCamera)}
      >
        <History size={15} aria-hidden="true" />
        恢复镜头
      </button>
    </div>
  );
}
