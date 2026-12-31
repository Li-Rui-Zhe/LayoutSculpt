"""用约 50 cm 的通行宽度比较摆放前后的连通区域。"""

from shapely.geometry import LineString, Polygon
from shapely.ops import unary_union

from .public_errors import diagnostic


def walking_issues(layout, items, walls, destinations):
    lines = {
        wall.id: LineString([(wall.start.x, wall.start.y), (wall.end.x, wall.end.y)])
        for wall in layout.walls if not wall.edit_hidden
    }
    entries = {
        i: lines[o.wall_id].interpolate(o.offset + o.width / 2)
        for i, o in enumerate(layout.openings)
        if not o.edit_hidden and o.wall_id in lines and o.kind in {"door", "passage"}
        and o.bottom <= .05 and o.height >= 1.8 and o.width >= .55
    }
    if not entries or (len(entries) == 1 and not destinations):
        return
    floor = Polygon([(p.x, p.y) for p in layout.outline]).difference(walls)
    occupied = unary_union([shape for _, item, shape in items
                            if item.elevation < 1.78 and item.elevation + item.height > .02])
    if occupied.is_empty:
        return

    def components(space):
        # 与建筑检查采用相同的半径，外门中心可在外轮廓边缘。
        inset = space.buffer(-.25, quad_segs=4)
        for part in getattr(inset, "geoms", [inset]):
            if part.area < .05:
                continue
            doors = {i for i, point in entries.items() if part.distance(point) <= .26}
            if doors:
                yield part, doors

    empty = list(components(floor))
    furnished = list(components(floor.difference(occupied)))
    for _, before in empty:
        if len(before) < 2:
            continue
        # 只报告摆家具后断开的门，避免将原本独立的空间误判为家具堵路。
        connected = max((doors & before for _, doors in furnished), key=len, default=set())
        for index in sorted(before - connected):
            yield "door_route", diagnostic("door_route", number=index + 1), "openings", index

    for index, label, zones in destinations:
        if any(part.intersects(zone) for part, _ in furnished for zone in zones):
            continue
        if any(part.intersects(zone) for part, _ in empty for zone in zones):
            yield "furniture_route", diagnostic("furniture_route", label=label), "furniture", index
