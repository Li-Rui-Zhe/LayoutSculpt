"""Shared footprints, clearance zones and height-aware wall geometry."""

import math
from itertools import pairwise

from shapely.geometry import LineString, Polygon
from shapely.ops import unary_union


def walls_at_height(layout, bottom, top):
    parts = []
    for wall in layout.walls:
        if wall.edit_hidden or bottom >= wall.height or top <= 0:
            continue
        line = LineString([(wall.start.x, wall.start.y), (wall.end.x, wall.end.y)])
        openings = [
            o for o in layout.openings if o.wall_id == wall.id and not o.edit_hidden
        ]
        cuts = sorted(
            {
                0,
                line.length,
                *[
                    max(0, min(line.length, x))
                    for o in openings
                    for x in (o.offset, o.offset + o.width)
                ],
            }
        )
        for start, end in pairwise(cuts):
            mid = (start + end) / 2
            hole = next(
                (o for o in openings if o.offset < mid < o.offset + o.width), None
            )
            if (
                hole
                and bottom >= hole.bottom - 1e-6
                and top <= hole.bottom + hole.height + 1e-6
            ):
                continue
            if end - start > 1e-9:
                parts.append(
                    LineString([line.interpolate(start), line.interpolate(end)]).buffer(
                        wall.thickness / 2, cap_style=2
                    )
                )
    return unary_union(parts)


def footprint(item):
    angle = math.radians(item.rotation)
    c, s = math.cos(angle), math.sin(angle)
    return Polygon(
        [
            (item.x + x * c - y * s, item.y + x * s + y * c)
            for x, y in [
                (-item.width / 2, -item.depth / 2),
                (item.width / 2, -item.depth / 2),
                (item.width / 2, item.depth / 2),
                (-item.width / 2, item.depth / 2),
            ]
        ]
    )


def solid_walls(layout):
    parts = []
    for wall in layout.walls:
        if wall.edit_hidden:
            continue
        line = LineString([(wall.start.x, wall.start.y), (wall.end.x, wall.end.y)])
        openings = sorted(
            [
                o
                for o in layout.openings
                if o.wall_id == wall.id and not o.edit_hidden and o.kind in {"door", "passage"}
            ],
            key=lambda o: o.offset,
        )
        cursor = 0
        for start, end in [(o.offset, o.offset + o.width) for o in openings] + [
            (line.length, line.length)
        ]:
            # 门洞端点换算到米后可能与墙端相差一个浮点尾数，避免生成零长墙段。
            if start - cursor > 1e-9:
                segment = LineString(
                    [line.interpolate(cursor), line.interpolate(start)]
                )
                parts.append(segment.buffer(wall.thickness / 2, cap_style=2))
            cursor = max(cursor, end)
    return unary_union(parts)


def door_clearances(layout, *, with_height=False):
    walls = {w.id: w for w in layout.walls}
    result = []
    for opening in layout.openings:
        if opening.edit_hidden or opening.kind not in {"door", "passage"}:
            continue
        wall = walls[opening.wall_id]
        if wall.edit_hidden:
            continue
        line = LineString([(wall.start.x, wall.start.y), (wall.end.x, wall.end.y)])
        a = line.interpolate(opening.offset + 0.06)
        b = line.interpolate(opening.offset + opening.width - 0.06)
        if a.distance(b) > 0.05:
            entry = (wall.id, LineString([a, b]).buffer(0.45, cap_style=2))
            result.append(
                (*entry, opening.bottom, opening.bottom + opening.height)
                if with_height
                else entry
            )
    return result


def excessive_overlap(item, shape, other, other_shape):
    if not shape.intersects(other_shape):
        return False
    # 只允许椅子部分收进桌下，两张桌子之间仍按普通家具处理。
    pair = {item.kind, other.kind}
    tucked = "chair" in pair and bool(pair & {"table", "desk"})
    allowed = min(shape.area, other_shape.area) * (.35 if tucked else .06)
    return shape.intersection(other_shape).area > max(.012, allowed)
