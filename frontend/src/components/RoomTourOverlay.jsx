import { useTranslation } from "react-i18next";
import { i18n } from "../i18n/index.js";
import { useEffect, useState, useRef } from "react";
import {
  ArrowLeft,
  ArrowUp,
  ArrowDown,
  ArrowRight,
  Map,
  X,
  ChevronRight,
  CircleHelp,
  Sparkles,
} from "lucide-react";
import { presets } from "../catalog.js";
import "./roomTour.css";

const movementButtons = [
  {
    direction: "forward",
    get label() {
      return i18n.t("tours.forward");
    },
    key: "W",
    Icon: ArrowUp,
  },
  {
    direction: "left",
    get label() {
      return i18n.t("tours.left");
    },
    key: "A",
    Icon: ArrowLeft,
  },
  {
    direction: "backward",
    get label() {
      return i18n.t("tours.back");
    },
    key: "S",
    Icon: ArrowDown,
  },
  {
    direction: "right",
    get label() {
      return i18n.t("tours.right");
    },
    key: "D",
    Icon: ArrowRight,
  },
];

function MoveButton({ direction, label, keyLabel, Icon, viewer }) {
  const { t } = useTranslation();
  const release = () => viewer.current?.tourMove(direction, false);
  useEffect(() => release, [direction, viewer]);
  return (
    <button
      type="button"
      className={`tour-move-button ${direction}`}
      aria-label={t("tours.holdToKeepMoving", { direction: label })}
      title={t("tours.holdButtonOr", { direction: label, keyLabel })}
      onPointerDown={(e) => {
        if (e.button !== 0 || e.isPrimary === false) return;
        e.preventDefault();
        e.currentTarget.focus({ preventScroll: true });
        e.currentTarget.setPointerCapture(e.pointerId);
        viewer.current?.tourMove(direction, true);
      }}
      onPointerUp={release}
      onPointerCancel={release}
      onLostPointerCapture={release}
      onBlur={release}
      onKeyDown={(e) => {
        if (e.key !== " " && e.key !== "Enter") return;
        e.preventDefault();
        viewer.current?.tourMove(direction, true);
      }}
      onKeyUp={(e) => {
        if (e.key !== " " && e.key !== "Enter") return;
        e.preventDefault();
        release();
      }}
      onClick={(e) => {
        // 读屏软件的虚拟点击没有按压过程，提供一次小步移动。
        if (e.detail === 0) viewer.current?.tourStep(direction);
      }}
    >
      <Icon size={17} aria-hidden="true" />
      <span>{label}</span>
    </button>
  );
}

export default function RoomTourOverlay({
  tour,
  viewer,
  onExit,
  preset,
  onPreset,
  onCaptureView,
}) {
  const { t } = useTranslation();
  const [mapOpen, setMapOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const mapPosition = useRef(null);
  useEffect(() => {
    if (!mapOpen || !tour.moving) return;
    let frame;
    const update = () => {
      const position = viewer.current?.cameraState()?.position;
      if (position && mapPosition.current) {
        mapPosition.current.setAttribute("cx", String(position[0]));
        mapPosition.current.setAttribute("cy", String(position[2]));
      }
      frame = requestAnimationFrame(update);
    };
    update();
    return () => cancelAnimationFrame(frame);
  }, [mapOpen, tour.moving, viewer]);
  useEffect(() => {
    const key = (e) => {
      if (
        e.key === "Escape" &&
        !e.defaultPrevented &&
        !document.querySelector("dialog[open]")
      ) {
        e.preventDefault();
        onExit();
      }
    };
    document.addEventListener("keydown", key);
    return () => document.removeEventListener("keydown", key);
  }, [onExit]);
  const room = tour.rooms.find((r) => r.id === tour.room);
  const points = tour.rooms.flatMap((r) => r.polygon);
  const xs = points.map((p) => p.x),
    ys = points.map((p) => p.y);
  const minX = Math.min(...xs),
    minY = Math.min(...ys),
    width = Math.max(...xs) - minX,
    height = Math.max(...ys) - minY;
  const connected = tour.portals
    .filter((p) => p.rooms.includes(tour.room))
    .map((p) => p.rooms.find((id) => id !== tour.room));
  return (
    <section
      className="room-tour-overlay"
      aria-label={t("tours.roomTourNavigation")}
    >
      <div className="tour-heading">
        <button className="tour-back" onClick={onExit}>
          <ArrowLeft size={16} />
          {t("tours.aerialView")}
        </button>
        <div>
          <small>{t("tours.walkIndoors")}</small>
          <h3>{room?.name}</h3>
        </div>
        <div
          className="tour-lighting"
          role="group"
          aria-label={t("tours.indoorLighting")}
        >
          {presets.map((p) => (
            <button
              key={p.id}
              aria-pressed={preset === p.id}
              onClick={() => onPreset?.(p.id)}
            >
              {t("canvas." + p.id)}
            </button>
          ))}
        </div>
        <button
          className="tour-map-toggle"
          aria-label={t("tours.roomMap")}
          title={t("tours.roomMap")}
          aria-expanded={mapOpen}
          onClick={() => {
            setMapOpen((v) => !v);
          }}
        >
          <Map size={16} />
          <span>{t("tours.roomMap")}</span>
        </button>
        <button
          type="button"
          className="tour-image"
          aria-label={t("tours.renderThisView")}
          title={t("tours.renderThisView")}
          onClick={onCaptureView}
        >
          <Sparkles size={16} aria-hidden="true" />
          <span>{t("tours.renderThisView")}</span>
        </button>
      </div>
      {!!tour.recommendations?.length && (
        <nav
          className="tour-recommended"
          aria-label={t("tours.suggestedRoomViews")}
        >
          <span>{t("tours.suggestedView")}</span>
          {tour.recommendations.map((room) => (
            <button
              key={room.id}
              onClick={() => viewer.current?.recommendedRoom(room.id)}
              title={t("tours.seeSuggestedViewsFor", { room: room.name })}
            >
              {room.name}
            </button>
          ))}
        </nav>
      )}
      {mapOpen && (
        <aside className="tour-map-panel" aria-label={t("tours.roomMap")}>
          <header>
            <b>{t("tours.youAreHere")}</b>
            <button
              aria-label={t("tours.collapseMap")}
              onClick={() => setMapOpen(false)}
            >
              <X size={16} />
            </button>
          </header>
          <svg
            viewBox={`${minX - 0.6} ${minY - 0.6} ${width + 1.2} ${height + 1.2}`}
            role="img"
            aria-label={t("tours.currentLocationUseTheRoomButtons")}
          >
            {tour.rooms.map((r) => (
              <polygon
                key={r.id}
                points={r.polygon.map((p) => `${p.x},${p.y}`).join(" ")}
                className={r.id === tour.room ? "current" : ""}
              />
            ))}
            {tour.position && (
              <circle
                ref={mapPosition}
                cx={tour.position.x}
                cy={tour.position.y}
                r={0.16}
                className="here"
              />
            )}
          </svg>
          <div className="tour-room-list">
            {tour.rooms.map((r) => (
              <button
                key={r.id}
                disabled={!r.stations.length}
                aria-current={r.id === tour.room ? "location" : undefined}
                onClick={() => viewer.current?.tourRoom(r.id)}
              >
                <span>{r.name}</span>
                <small>
                  {!r.stations.length
                    ? t("tours.noStandingSpace")
                    : r.id === tour.room
                      ? t("tours.currentLocation")
                      : connected.includes(r.id)
                        ? t("tours.adjacentRooms")
                        : t("tours.quickSwitch")}
                </small>
                <ChevronRight size={12} />
              </button>
            ))}
          </div>
          <p>{t("tours.walkThroughDoorwaysAndOpenPassages")}</p>
        </aside>
      )}
      <div
        className="tour-movement-pad"
        role="group"
        aria-label={t("tours.movementDirection")}
      >
        <span className="tour-pad-label">{t("tours.holdToMoveWasd")}</span>
        <div className="tour-pad-buttons">
          {movementButtons.map(({ key, ...button }) => (
            <MoveButton
              key={button.direction}
              {...button}
              keyLabel={key}
              viewer={viewer}
            />
          ))}
        </div>
      </div>
      <div className="tour-bottom">
        <div className="tour-hint-header">
          <span>{t("tours.clickFloorToMoveDragTo")}</span>
          <button
            type="button"
            className="tour-help-toggle"
            aria-expanded={helpOpen}
            aria-label={
              helpOpen ? t("tours.hideControls") : t("tours.showControls")
            }
            onClick={() => setHelpOpen((v) => !v)}
          >
            <CircleHelp size={14} />
          </button>
        </div>
        {(tour.message || (tour.moving && !tour.manual)) && (
          <p className="tour-move-status" role="status">
            {tour.message || t("tours.movingToDestination")}
          </p>
        )}
        {helpOpen && (
          <small className="tour-help-detail">
            {t("tours.wasdToMoveShiftToSpeed")}
            <br />
            {t("tours.scrollToChangeFieldOfView")}
            <br />
            {t("tours.walkThroughFurnitureAndDoorwaysNearby")}
          </small>
        )}
      </div>
      <span className="tour-room-announcement" role="status">
        {t("tours.current")} {room?.name}
      </span>
    </section>
  );
}
