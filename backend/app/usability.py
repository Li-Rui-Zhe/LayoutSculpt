"""通行检查与自动方案的局部优化。人工保存只检查。"""
import math
from itertools import pairwise

from shapely.geometry import Polygon
from shapely.geometry.polygon import orient
from shapely.ops import unary_union

from .opening_visuals import opening_parts
from .placement_geometry import walls_at_height
from .quality import footprint
from .schemas import Furniture
from .white_furniture import WHITE_FURNITURE


def door_sweeps(layout):
    """按实际铰链和开向计算，供摆放与复核共用。"""
    walls = {wall.id: wall for wall in layout.walls}
    for index, opening in enumerate(layout.openings):
        if opening.kind != "door" or not opening.door_leaf or opening.door_style == "sliding" or opening.edit_hidden:
            continue
        wall = walls[opening.wall_id]
        if wall.edit_hidden:
            continue
        length = math.hypot(wall.end.x-wall.start.x, wall.end.y-wall.start.y)
        c, s = (wall.end.x-wall.start.x)/length, (wall.end.y-wall.start.y)/length
        shapes = []
        # Use the same leaf parts as the renderer, including hinge and double doors.
        for angle in range(0, math.ceil(max(90, opening.angle)) + 1, 5):
            data = {**opening.model_dump(), "angle": min(angle, max(90, opening.angle))}
            for part in opening_parts(data, wall.thickness):
                if part["name"] not in {"单开门扇", "双开门扇"}:
                    continue
                ca, sa = math.cos(part["angle"]), math.sin(part["angle"])
                points = []
                for x, z in [(-1,-1), (1,-1), (1,1), (-1,1)]:
                    x, z = x*part["size"][0]/2, z*part["size"][2]/2
                    u = opening.offset + part["position"][0] + ca*x + sa*z
                    v = part["position"][2] - sa*x + ca*z
                    points.append((wall.start.x+c*u-s*v, wall.start.y+s*u+c*v))
                shapes.append(Polygon(points))
        if shapes:
            sweep = unary_union(shapes).buffer(.025)
            yield index, opening, sweep


def zone(item, x0, y0, x1, y1):
    c, s = math.cos(math.radians(item.rotation)), math.sin(math.radians(item.rotation))
    return Polygon([(item.x+c*x-s*y, item.y+s*x+c*y) for x,y in [(x0,y0),(x1,y0),(x1,y1),(x0,y1)]])


def access_issues(plan, layout, *, sweeps=None, wall_spans=None, only_index=None):
    items = [(i, item, footprint(item)) for i, item in enumerate(plan.items)
             if not item.edit_hidden and item.kind != "rug"]
    if wall_spans is None:
        wall_spans = {}
    issues = []

    def warn(code, text, type, index):
        issues.append({"code": code, "severity": "warning", "category": "access",
                       "text": text, "type": type, "index": index})

    if sweeps is None:
        sweeps = door_sweeps(layout)
    for index, opening, sweep in sweeps:
        blocked = [item.name or item.kind for _, item, shape in items
                   if item.elevation < opening.bottom+opening.height and item.elevation+item.height > opening.bottom
                   and sweep.intersects(shape) and sweep.intersection(shape).area > .012]
        if blocked:
            warn("door_swing", f"门 {index+1} 的开启范围可能碰到{'、'.join(blocked[:3])}，建议检查开门方向或家具位置", "openings", index)

    def obstructed(area, index, bottom=0, top=1.8):
        # 使用空间也有高度：低台面不挡吊柜门，高吊柜不挡拉椅。
        span = (bottom, top)
        if span not in wall_spans:
            wall_spans[span] = walls_at_height(layout, bottom, top)
        obstacles = [wall_spans[span], *[
            shape for i, item, shape in items if i != index
            and item.elevation < top - .02 and item.elevation + item.height > bottom + .02
        ]]
        return any(area.intersects(shape) and area.intersection(shape).area > .025 for shape in obstacles)

    for index, item, _ in items:
        if only_index is not None and index != only_index:
            continue
        w, d = item.width/2, item.depth/2
        label = item.name or item.kind
        if item.kind in {"cabinet", "shoe_cabinet", "refrigerator", "washing_machine"}:
            area = zone(item, -w+.06, d+.03, w-.06, d+.6)
            wall_mounted = item.kind == "cabinet" and item.elevation >= 1.2
            blocked = obstructed(area, index, item.elevation, item.elevation + item.height) if wall_mounted else obstructed(area, index)
            # 吊柜允许下方操作台，但台面前仍需留出站立空间。
            if wall_mounted:
                standing = zone(item, -w+.06, d+.4, w-.06, d+1.0)
                blocked = blocked or obstructed(standing, index, 0, 1.8)
            if blocked:
                warn("front_access", f"{label}正面约 60 cm 使用空间可能受挡，请检查开门、取物是否方便", "furniture", index)
        if item.kind == "bed":
            left = zone(item, -w-.55, -d+.35, -w-.03, d-.1)
            right = zone(item, w+.03, -d+.35, w+.55, d-.1)
            if obstructed(left, index) and obstructed(right, index):
                warn("bed_access", f"{label}两侧的上下床空间都比较紧，建议至少留出一侧约 55 cm", "furniture", index)
        if item.kind == "chair":
            # Chair fronts face +Y; the pull-out zone is behind the backrest.
            area = zone(item, -w+.04, -d-.5, w-.04, -d-.03)
            if obstructed(area, index):
                warn("chair_access", f"{label}后方拉椅空间可能不足，建议留出约 50 cm", "furniture", index)
    return issues


def fixture_sizes(kind, assets, white):
    if assets:
        variants = {"bed", "bed_queen", "bed_single"} if kind == "bed" else {"sink"}
        for asset in assets.values():
            if asset.get("kind") == kind and asset.get("catalog_kind") in variants:
                yield asset["name"], asset["dimensions"], {"asset_id": asset["asset_id"]}
        return
    sizes = [
        ("bedDouble", WHITE_FURNITURE["bedDouble"]["size"]),
        ("bedDouble", (1.5, 2, 1)),
        ("bedSingle", WHITE_FURNITURE["bedSingle"]["size"]),
        ("bedSingle", (.9, 1.9, .9)),
    ] if kind == "bed" else [
        ("basin", WHITE_FURNITURE["basin"]["size"]),
        ("basin", (.55, .4, .88)),
    ]
    for key, size in sizes:
        yield WHITE_FURNITURE[key]["label"], size, {"white_template": key if white else None}


def wall_candidates(room, kind, free, sizes):
    # 以实际净空边缘为家具背面，按墙的切向和内法线计算，无需假定房间为矩形。
    edges = []
    for part in getattr(free, "geoms", [free]):
        if part.geom_type != "Polygon" or part.is_empty:
            continue
        points = orient(part).exterior.coords
        for (x, y), (end_x, end_y) in pairwise(points):
            length = math.hypot(end_x - x, end_y - y)
            if length >= .55:
                edges.append((length, x, y, (end_x - x) / length, (end_y - y) / length))
    for name, (width, depth, height), fields in sizes:
        for length, x, y, c, s in sorted(edges, reverse=True):
            margin = width / 2 + .025
            if length < margin * 2:
                continue
            for offset in (length / 2, margin, length - margin, length / 3, 2 * length / 3):
                if not margin <= offset <= length - margin:
                    continue
                cx = x + offset * c - (depth / 2 + .025) * s
                cy = y + offset * s + (depth / 2 + .025) * c
                if max(abs(cx), abs(cy)) > 60:
                    continue
                yield Furniture(room_id=room.id, name=name, kind=kind, x=cx, y=cy,
                                width=width, depth=depth, height=height, placement_surface="floor",
                                rotation=math.degrees(math.atan2(s, c)), **fields)


def complete_missing_furniture(plan, layout, gaps, assets, *, white):
    """局部补放核心家具，已有布置作为固定障碍。其余缺项仍交由规划模型处理。"""
    from .quality import door_clearances, furnishing_issues, solid_walls

    targets = {gap["room_id"]: gap["kinds"][0] for gap in gaps
               if gap["kinds"] in (["bed"], ["sink"])}
    if not targets:
        return
    walls = solid_walls(layout)
    sweeps = list(door_sweeps(layout))
    obstacles = [door for _, door in door_clearances(layout)]
    obstacles.extend(sweep for _, _, sweep in sweeps)
    wall_spans = {}
    baseline = access_issues(plan, layout, sweeps=sweeps, wall_spans=wall_spans)
    for room in layout.rooms:
        kind = targets.get(room.id)
        if not kind or room.edit_hidden or len(plan.items) >= 90:
            continue
        existing = [item for item in plan.items if item.room_id == room.id]
        if any(item.kind == kind for item in existing):
            continue
        # 优先保留坐便器及其正面净空，空卫生间交给 AI 一起规划。
        toilets = [item for item in existing if item.kind == "toilet" and not item.edit_hidden]
        if kind == "sink" and not toilets:
            continue
        occupied = [footprint(item) for item in plan.items
                    if not item.edit_hidden and item.kind != "rug" and item.elevation < 1.8]
        occupied.extend(zone(i, -.3, i.depth / 2, .3, i.depth / 2 + .55) for i in toilets)
        free = Polygon([(p.x, p.y) for p in room.polygon]).difference(walls)
        clear = free.difference(unary_union([*obstacles, *occupied]))
        for item in wall_candidates(room, kind, free, fixture_sizes(kind, assets, white)):
            if not clear.covers(footprint(item)):
                continue
            if kind == "sink":
                front = zone(item, -.25, item.depth / 2, .25, item.depth / 2 + .55)
                if not free.covers(front) or any(front.intersects(shape) for shape in occupied):
                    continue
            proposed = plan.model_copy(update={"items": [*plan.items, item]})
            warnings = access_issues(proposed, layout, sweeps=sweeps, wall_spans=wall_spans)
            if warnings != baseline or furnishing_issues(proposed, layout):
                continue
            plan.items.append(item)
            plan.notes = [f"已按{room.name}的可用空间靠墙补放{item.name}。", *plan.notes][:20]
            break


def access_candidates(item):
    # 柜门贴墙时先就地换朝向，床优先横移，保留床头方向。
    if item.kind in {"cabinet", "shoe_cabinet", "refrigerator", "washing_machine"}:
        yield item.model_copy(update={"rotation": item.rotation % 360 - 180}), "调整正面朝向"
    angle = math.radians(item.rotation)
    c, s = math.cos(angle), math.sin(angle)
    directions = [(c, s), (-c, -s)]
    if item.kind != "bed":
        directions.extend([(-s, c), (s, -c)])
    for step in (.05, .1, .15, .2, .25, .3):
        for dx, dy in directions:
            yield item.model_copy(update={
                "x": round(item.x + dx * step, 6),
                "y": round(item.y + dy * step, 6),
            }), f"微调 {round(step * 100)} cm"


def improve_access(plan, layout):
    """只接受消除当前提示、未引入其他问题的局部调整。"""
    from .quality import furnishing_issues

    sweeps = list(door_sweeps(layout))
    wall_spans = {}

    def warnings(proposal):
        return {(issue["type"], issue["index"], issue["code"], issue["text"])
                for issue in access_issues(proposal, layout, sweeps=sweeps, wall_spans=wall_spans)}

    baseline = warnings(plan)
    targets = sorted({index for kind, index, _, _ in baseline if kind == "furniture"})
    if not targets or furnishing_issues(plan, layout):
        return []
    rooms = {room.id: Polygon([(p.x, p.y) for p in room.polygon]) for room in layout.rooms}
    children = {item.parent_furniture_id for item in plan.items if item.parent_furniture_id}
    changes = []
    for index in targets[:8]:
        item = plan.items[index]
        if (item.edit_locked or item.edit_hidden or item.edit_group or item.parent_furniture_id or item.edit_id in children
                or item.elevation > .05 or item.room_id not in rooms):
            continue
        if not any(kind == "furniture" and i == index for kind, i, _, _ in baseline):
            continue
        proposal = plan.model_copy(update={"items": list(plan.items)})
        for candidate, action in access_candidates(item):
            if not rooms[item.room_id].covers(footprint(candidate)):
                continue
            proposal.items[index] = candidate
            if access_issues(proposal, layout, sweeps=(), wall_spans=wall_spans, only_index=index):
                continue
            remaining = warnings(proposal)
            if not remaining < baseline:
                continue
            if furnishing_issues(proposal, layout):
                continue
            plan.items[index] = candidate
            baseline = remaining
            changes.append(f"{item.name or item.kind}{action}，为使用空间留出余量")
            break
    return changes
