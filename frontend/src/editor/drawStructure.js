import rules from "../../../shared/space-rules.json" with { type: "json" };
import { clone, overlapArea, polygonArea, simplePolygon } from "./geometry.js";

export function drawStructure(document, type, points, t) {
  const next = clone(document);
  if (type === "walls") {
    if (
      points.length !== 2 ||
      Math.hypot(points[1].x - points[0].x, points[1].y - points[0].y) < 0.05
    )
      throw Error(t("live.useTwoDistinctEndpointsAtLeast"));
    if (next.layout.walls.length >= rules.maxWalls)
      throw Error(t("live.wallLimit"));
    next.layout.walls.push({
      id: `manual_${crypto.randomUUID().slice(0, 12)}`,
      start: points[0],
      end: points[1],
      thickness: 0.12,
      height: 2.7,
      exterior: false,
      finish: "default",
    });
  } else {
    if (
      points.length < 3 ||
      points.length > rules.maxRoomCorners ||
      !simplePolygon(points) ||
      polygonArea(points) < 0.2
    )
      throw Error(t("live.drawAtLeastThreeCornersWithout"));
    if (next.layout.rooms.length >= rules.maxRooms)
      throw Error(t("live.roomLimit"));
    if (
      next.layout.rooms.some(
        (r) =>
          simplePolygon(r.polygon) && overlapArea(points, r.polygon) > 1e-6,
      )
    )
      throw Error(t("live.theNewSpaceOverlapsAnExisting"));
    next.layout.rooms.push({
      id: `room_${crypto.randomUUID().slice(0, 12)}`,
      name: t("live.newSpace", { number: next.layout.rooms.length + 1 }),
      kind: "other",
      polygon: points,
      floor_finish: "default",
      floor_enabled: true,
    });
  }
  return next;
}
