"""Shared footprints, clearance zones and height-aware wall geometry."""

import math
from itertools import pairwise

from shapely.geometry import LineString, Polygon
from shapely.ops import unary_union

from .spatial.rules import RULES


def walls_at_height(layout, bottom, top):
    parts = []
    for wall in layout.walls:
        if wall.edit_hidden or bottom >= wall.height - 1e-6 or top <= 1e-6:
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
                and min(top, wall.height) <= hole.bottom + hole.height + 1e-6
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
        # Negative interpolation distances start at the opposite wall end.
        if wall.edit_hidden or opening.width <= 2 * RULES["doorInset"] + 0.05:
            continue
        line = LineString([(wall.start.x, wall.start.y), (wall.end.x, wall.end.y)])
        a = line.interpolate(opening.offset + RULES["doorInset"])
        b = line.interpolate(opening.offset + opening.width - RULES["doorInset"])
        entry = (wall.id, LineString([a, b]).buffer(RULES["doorClearance"], cap_style=2))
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
    allowed = min(shape.area, other_shape.area) * (RULES["tuckedChairRatio"] if tucked else RULES["overlapRatio"])
    return shape.intersection(other_shape).area > max(RULES["minOverlapArea"], allowed)


def blocked_doors(item, shape, doors):
    for wall_id, clearance, bottom, top in doors:
        if (min(item.elevation + item.height, top) > max(item.elevation, bottom) + 1e-6
                and shape.intersection(clearance).area > RULES["doorOverlapArea"]):
            yield wall_id


def furniture_collision(item, shape, other, other_shape):
    if "rug" in {item.kind, other.kind}:
        return False
    if min(item.elevation + item.height, other.elevation + other.height) <= max(item.elevation, other.elevation) + 1e-6:
        return False
    return excessive_overlap(item, shape, other, other_shape)
