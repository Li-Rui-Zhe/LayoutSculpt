import clipping from "polygon-clipping";
import { clipRing, polygonArea } from "./planShapes.js";
import { clone, problems, simplePolygon, itemFits } from "./geometry.js";
import { deriveOutline } from "./autoOutline.js";
import { lockedChange } from "./objectIdentity.js";

// Offer both ownership choices. A room can only represent one solid ring.
export function roomRepairs(doc, issue, issues) {
  if (issue.code !== "room_overlap") return [];
  const { index, otherIndex } = issue;
  const remaining = new Set(
    issues.filter((i) => i !== issue).map((i) => i.text),
  );
  return [
    [index, otherIndex],
    [otherIndex, index],
  ].flatMap(([cut, keep]) => {
    const room = doc.layout.rooms[cut],
      neighbor = doc.layout.rooms[keep];
    if (!room || !neighbor || room.edit_locked) return [];
    try {
      const parts = clipping.difference(
        clipRing(room.polygon),
        clipRing(neighbor.polygon),
      );
      if (parts.length !== 1 || parts[0].length !== 1) return [];
      const polygon = parts[0][0].slice(0, -1).map(([x, y]) => ({ x, y }));
      if (
        polygon.length > 24 ||
        !simplePolygon(polygon) ||
        polygonArea(polygon) < 0.2
      )
        return [];
      const next = clone(doc);
      const changed = next.layout.rooms[cut];
      changed.polygon = polygon;
      if (
        doc.furniture.items.some(
          (item) =>
            item.room_id === room.id &&
            !item.edit_hidden &&
            itemFits(item, room) &&
            !itemFits(item, changed),
        )
      )
        return [];
      const { outline } = deriveOutline(next.layout);
      if (!outline) return [];
      next.layout.outline = outline;
      if (
        lockedChange(doc, next) ||
        problems(next).some(
          (i) =>
            !remaining.has(i.text) ||
            (i.code === issue.code &&
              i.index === index &&
              i.otherIndex === otherIndex),
        )
      )
        return [];
      return [
        {
          next,
          name: neighbor.name,
          cut: room.name,
          area: polygonArea(room.polygon) - polygonArea(polygon),
        },
      ];
    } catch {
      return [];
    }
  });
}

export function overlapPaths(rooms, issues) {
  return issues
    .filter((i) => i.code === "room_overlap")
    .flatMap(({ index, otherIndex }) =>
      clipping
        .intersection(
          clipRing(rooms[index].polygon),
          clipRing(rooms[otherIndex].polygon),
        )
        .map((poly) =>
          poly.map((ring) => "M" + ring.join(" L") + " Z").join(" "),
        ),
    );
}
