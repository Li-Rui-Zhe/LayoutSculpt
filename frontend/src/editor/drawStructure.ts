import { localError } from "../apiErrors.js";
import rules from "../../../shared/space-rules.json" with { type: "json" };
import type { ManualEditRequest, Point } from "../generated/types.gen";
import { overlapArea, polygonArea, simplePolygon } from "./layoutGeometry.js";

type Draft = Pick<ManualEditRequest, "layout" | "furniture">;
type Translate = (key: string, values?: { number: number }) => string;
export function drawStructure(
  document: Draft,
  type: "walls" | "rooms",
  points: Point[],
  t: Translate,
): Draft {
  const next = structuredClone(document);
  if (type === "walls") {
    if (
      points.length !== 2 ||
      Math.hypot(points[1].x - points[0].x, points[1].y - points[0].y) < 0.05
    )
      throw localError("live.useTwoDistinctEndpointsAtLeast");
    if (next.layout.walls.length >= rules.maxWalls)
      throw localError("live.wallLimit");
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
      throw localError("live.drawAtLeastThreeCornersWithout");
    if (next.layout.rooms.length >= rules.maxRooms)
      throw localError("live.roomLimit");
    if (
      next.layout.rooms.some(
        (r) =>
          simplePolygon(r.polygon) && overlapArea(points, r.polygon) > 1e-6,
      )
    )
      throw localError("live.theNewSpaceOverlapsAnExisting");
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
