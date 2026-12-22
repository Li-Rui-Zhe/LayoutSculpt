import { furnitureNames, round } from "./geometry.js";

export default function FurniturePlacementBar({ placementTools, rooms, busy }) {
  const {
    placement,
    placementResult,
    canRotate,
    rotatePlacement,
    autoPlacement,
    confirmPlacement,
    cancelPlacement,
  } = placementTools;
  return (
    <section
      className="furniture-placement-bar"
      aria-label="家具放置"
      data-valid={placementResult?.valid ?? true}
    >
      <div>
        <strong>
          正在放置 ·{" "}
          {placement.template.name || furnitureNames[placement.template.kind]}
        </strong>
        <span>
          {placementResult?.item.room_id
            ? `${rooms.find((r) => r.id === placementResult.item.room_id)?.name || ""} · `
            : ""}
          {round(placement.template.width)} × {round(placement.template.depth)}{" "}
          米 · {round(placementResult?.item.rotation ?? placement.rotation)}°
        </span>
        <p role="status">
          {placement.suggested && placementResult?.valid
            ? "已找到建议落点，尚未添加。确认放置，或移动鼠标换个位置。"
            : placementResult?.message ||
              (!canRotate
                ? "移动到墙边预览安装位置，点击放下；Esc 取消。"
                : "移动鼠标预览占地，点击画布放下；R 旋转，Esc 取消。")}
        </p>
        {!canRotate && <small>靠近墙面自动吸附，方向随墙面调整。</small>}
      </div>
      <div className="furniture-placement-actions">
        <button
          type="button"
          disabled={busy || !canRotate}
          onClick={rotatePlacement}
        >
          旋转 90°
        </button>
        <button type="button" disabled={busy} onClick={autoPlacement}>
          自动找空位
        </button>
        <button
          type="button"
          disabled={busy || !placementResult?.valid}
          onClick={() => confirmPlacement()}
        >
          确认放置
        </button>
        <button type="button" onClick={cancelPlacement}>
          取消
        </button>
      </div>
    </section>
  );
}
