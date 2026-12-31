"""通行检查与自动方案的局部优化。人工保存只检查。"""
import math
from itertools import islice, pairwise, product

from shapely.geometry import Polygon
from shapely.geometry.polygon import orient
from shapely.ops import unary_union

from .furnishing_quality import mounted_on_wall, room_use, supports_device
from .opening_visuals import opening_parts
from .placement_geometry import (
    door_clearances,
    footprint,
    furniture_collision,
    solid_walls,
    walls_at_height,
)
from .public_errors import diagnostic, diagnostic_language
from .report_labels import builtin_name, template_name
from .schemas import Furniture
from .spatial.constraints import furnishing_issues
from .spatial.rules import RULES
from .walking_routes import walking_issues
from .white_furniture import TEMPLATE_BY_ASSET, WHITE_FURNITURE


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
                if part["role"] != "leaf":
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


def bedside_zones(item):
    w, d = item.width / 2, item.depth / 2
    return (
        zone(item, -w-.55, -d+.35, -w-.03, d-.1),
        zone(item, w+.03, -d+.35, w+.55, d-.1),
    )


def chair_pullout(item):
    # 椅面朝局部 +Y，拉椅空间在椅背后方。
    w, d = item.width / 2, item.depth / 2
    return zone(item, -w+.04, -d-.5, w-.04, -d-.03)


def plant_clearances(accepted, room_id):
    """已有一侧能上下床时，也避免新增盆栽占用另一侧或床尾转角。"""
    for item, _ in accepted:
        if item.room_id != room_id or item.edit_hidden or item.elevation > .05:
            continue
        if item.kind == "bed":
            yield from bedside_zones(item)
            w, d = item.width / 2, item.depth / 2
            yield zone(item, -w-.55, d-.1, w+.55, d+.55)
        elif item.kind == "chair":
            yield chair_pullout(item)


def access_items(plan):
    return [(i, item, footprint(item)) for i, item in enumerate(plan.items)
            if not item.edit_hidden and item.kind != "rug"]


def door_blockers(items, sweeps, *, tolerance=.012):
    for index, opening, sweep in sweeps:
        blocked = [(i, item.name or item.kind) for i, item, shape in items
                   if item.elevation < opening.bottom + opening.height
                   and item.elevation + item.height > opening.bottom
                   and sweep.intersects(shape) and sweep.intersection(shape).area > tolerance]
        if blocked:
            yield index, blocked


def access_issues(plan, layout, *, sweeps=None, wall_spans=None, only_index=None, items=None,
                  tolerance=.025):
    if items is None:
        items = access_items(plan)
    if wall_spans is None:
        wall_spans = {}
    issues = []

    def warn(code, text, type, index):
        issues.append({"code": code, "severity": "warning", "category": "access",
                       "text": text, "type": type, "index": index})

    if sweeps is None:
        sweeps = door_sweeps(layout)
    for index, blocked in door_blockers(items, sweeps):
        names = ("、" if diagnostic_language.get() == "zh" else ", ").join(name for _, name in blocked[:3])
        warn("door_swing", diagnostic("door_swing", number=index + 1, names=names), "openings", index)

    def walls(bottom, top):
        span = (bottom, top)
        if span not in wall_spans:
            wall_spans[span] = walls_at_height(layout, bottom, top)
        return wall_spans[span]

    def obstructed(area, index, bottom=0, top=1.8, *, head=None):
        # 使用空间也有高度：低台面不挡吊柜门，高吊柜不挡拉椅。
        if area.intersection(walls(bottom, top)).area > tolerance:
            return True
        for i, other, shape in items:
            if i == index or other.elevation >= top - .02 or other.elevation + other.height <= bottom + .02:
                continue
            if not area.intersects(shape):
                continue
            if head is not None and other.kind == "nightstand" and head.covers(shape):
                continue
            if area.intersection(shape).area > tolerance:
                return True
        return False

    destinations = []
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
                warn("front_access", diagnostic("front_access", label=label), "furniture", index)
            elif not wall_mounted:
                destinations.append((index, label, [area]))
        if item.kind == "bed":
            # 只放行完全位于床头 60 cm 内的床头柜，床中段仍需留足上下床空间。
            head = zone(item, -w-.85, -d-.2, w+.85, -d+min(.6, item.depth * .35))
            clear = [side for side in bedside_zones(item) if not obstructed(side, index, head=head)]
            if not clear:
                warn("bed_access", diagnostic("bed_access", label=label), "furniture", index)
            else:
                destinations.append((index, label, clear))
        if item.kind == "chair" and obstructed(chair_pullout(item), index):
            warn("chair_access", diagnostic("chair_access", label=label), "furniture", index)
    if only_index is None and items:
        for issue in walking_issues(layout, items, walls(.05, 1.8), destinations):
            warn(*issue)
    return issues


def access_signature(plan, layout, sweeps, wall_spans):
    """Compare placements by affected objects, including every door blocker."""
    items = access_items(plan)
    issues = access_issues(plan, layout, sweeps=(), wall_spans=wall_spans, items=items)
    signature = {(issue["code"], issue["index"]) for issue in issues}
    signature.update(
        ("door_swing", door, index)
        for door, blocked in door_blockers(items, sweeps)
        for index, _ in blocked
    )
    return signature


def template_sizes(keys, assets, white):
    """从模板目录取标准款和紧凑尺寸，专用款留给明确的设计要求。"""
    language = diagnostic_language.get()
    for key in keys:
        entry = WHITE_FURNITURE[key]
        if assets:
            for asset in assets.values():
                variant = asset.get("catalog_kind")
                if (asset.get("kind") == entry["kind"] and TEMPLATE_BY_ASSET.get(variant) == key
                        and (len(entry["catalog"]) == 1 or variant not in entry.get("uses", {}))):
                    name = asset["name"]
                    if asset.get("source") == "builtin":
                        name = builtin_name(variant, language) or name
                    yield name, asset["dimensions"], {"asset_id": asset["asset_id"]}
        else:
            fields = {"white_template": key if white else None}
            name = template_name(key, language)
            yield name, entry["size"], fields
            if "compact_size" in entry:
                yield name, entry["compact_size"], fields


def wall_candidates(room, kind, free, sizes, *, back_gap=.025):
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
            margin = max(width / 2 + .025, .25 if kind == "sink" else 0)
            if length < margin * 2:
                continue
            offsets = (length / 2, margin, length - margin, length / 3, 2 * length / 3)
            if kind == "toilet":
                offsets += tuple(margin + i * .05 for i in range(1, min(60, int(length / .05))))
            for offset in offsets:
                if not margin <= offset <= length - margin:
                    continue
                cx = x + offset * c - (depth / 2 + back_gap) * s
                cy = y + offset * s + (depth / 2 + back_gap) * c
                if max(abs(cx), abs(cy)) > 60:
                    continue
                yield Furniture(room_id=room.id, name=name, auto_name=True, kind=kind, x=cx, y=cy,
                                width=width, depth=depth, height=height, placement_surface="floor",
                                rotation=math.degrees(math.atan2(s, c)), **fields)


def bathroom_options(item, room, free, layout, children):
    """仅允许自动白模沿原安装面小幅调整，保留安装高度和朝向。"""

    yield item
    if (item.white_template not in {"wallBasin", "openShower"} or item.edit_locked
            or item.edit_group or item.parent_furniture_id or item.edit_id in children
            or item.size_reference or item.asset_id or item.source_asset_id or item.diy):
        return
    # 沿墙允许在一件紧凑洁具的宽度内寻找空位，垂直方向仅贴回原墙面。
    angle = math.radians(item.rotation)
    max_shift = min(item.width, .40)
    widths = [item.width]
    if item.white_template == "wallBasin" and .4 < item.width <= .5:
        widths.append(.4)
    if item.white_template == "openShower" and .8 < item.width <= .88:
        widths.append(.8)
    for width in widths:
        sizes = [(item.name, (width, item.depth, item.height), {})]
        for pos in wall_candidates(room, item.kind, free, sizes, back_gap=.005):
            if abs(math.remainder(pos.rotation - item.rotation, 360)) > .01:
                continue
            dx, dy = pos.x - item.x, pos.y - item.y
            if abs(-dx * math.sin(angle) + dy * math.cos(angle)) > .15:
                continue
            if math.hypot(dx, dy) > max_shift:
                continue
            moved = item.model_copy(update={"x": pos.x, "y": pos.y, "width": width})
            if free.covers(footprint(moved)) and mounted_on_wall(moved, layout):
                yield moved


def complete_bathroom(plan, room, layout, free, obstacles, sweeps, baseline, wall_spans):
    """先找空位，再尝试调整同室盆、花洒。只接受整组净空和全屋检查都通过的方案。"""
    from .shower_layout import SHOWER_KINDS, entrance

    fixtures = [(i, item) for i, item in enumerate(plan.items)
                if item.room_id == room.id and not item.edit_hidden
                and item.kind in SHOWER_KINDS | {"sink"}]
    if len(fixtures) > 2 or not any(item.kind == "sink" for _, item in fixtures):
        return
    indices = {i for i, _ in fixtures}
    fixed = [shape for i, item, shape in access_items(plan)
             if i not in indices and item.elevation < 1.8 and free.intersects(shape)]
    usable = free.difference(unary_union(fixed))
    clear = usable.difference(unary_union(obstacles))

    def spaces(item):
        front = (entrance(item) if item.kind in SHOWER_KINDS
                 else zone(item, -.25, item.depth / 2, .25, item.depth / 2 + .55))
        shape = footprint(item)
        sides = None
        if item.kind == "toilet":
            # 两侧与硬墙、固定物各留 10 cm，开放湿区地面可以相邻。
            sides = zone(item, -.30, -item.depth / 2, .30, item.depth / 2)
            if not usable.covers(sides):
                return None
        if usable.covers(front) and clear.covers(shape):
            return item, shape, front, sides

    children = {i.parent_furniture_id for i in plan.items if i.parent_furniture_id}
    options = []
    for _, item in fixtures:
        choices = bathroom_options(item, room, free, layout, children)
        valid = (spaces(candidate) for candidate in choices)
        options.append(list(islice(filter(None, valid), 8)))
    if not all(options) or furnishing_issues(plan, layout):
        return
    sizes = [(diagnostic("toilet_label"), WHITE_FURNITURE["toilet"]["size"], {"white_template": "toilet"}),
             (diagnostic("compact_toilet_label"), (.4, .58, .75), {"white_template": "toilet"})]
    toilets = []
    for candidate in islice(wall_candidates(room, "toilet", free, sizes), 400):
        space = spaces(candidate)
        if space:
            toilets.append(space)

    def cost(group):
        return sum(math.hypot(other.x - item.x, other.y - item.y) + abs(other.width - item.width)
                   for (_, item), (other, _, _, _) in zip(fixtures, group))

    def clash(first, second):
        _, shape, front, sides = first
        item, other, access, _ = second
        if sides is not None and item.kind != "shower_open" and sides.intersects(other):
            return True
        return shape.intersects(other) or shape.intersects(access) or front.intersects(other)

    if not toilets:
        return
    # 最多 8 × 8 组洁具，仅对通过本房间净空检查的前 12 个候选做全屋复核。
    checks = 0
    for group in sorted(product(*options), key=cost):
        if len(group) == 2 and clash(*group):
            continue
        for space in toilets:
            if any(clash(space, other) for other in group):
                continue
            toilet = space[0]
            checks += 1
            if checks > 12:
                return
            if not mounted_on_wall(toilet, layout):
                continue
            items = [*plan.items, toilet]
            for (index, _), (candidate, _, _, _) in zip(fixtures, group):
                items[index] = candidate
            proposed = plan.model_copy(update={"items": items})
            if furnishing_issues(proposed, layout):
                continue
            if access_signature(proposed, layout, sweeps, wall_spans) != baseline:
                continue
            plan.items = items
            action = diagnostic("fixtures_rearranged") if cost(group) else ""
            note = diagnostic("toilet_added", room=room.name, action=action, toilet=toilet.name)
            plan.notes = [note, *plan.notes][:20]
            return


def seat_sizes(room, assets, white):
    keys = ["officeChair", "chair"] if room.kind == "study" else ["chair"]
    return template_sizes(keys, assets, white)


def complete_seating(plan, layout, room, free, assets, white, sweeps, baseline, wall_spans):
    """从桌子的局部坐标生成对坐和单座方案，桌面和已有家具保持原位。"""

    tables = [item for item in plan.items if item.room_id == room.id and not item.edit_hidden
              and item.kind in {"table", "desk"} and .65 <= item.height <= .85 and item.elevation < .05]
    if not tables:
        return
    table = max(tables, key=lambda t: (t.kind == "desk" and room.kind == "study", t.width * t.depth))
    pairs = room.kind == "dining" and len(plan.items) + 2 <= RULES["maxFurniture"]
    for name, (width, depth, height), fields in seat_sizes(room, assets, white):
        if not RULES["chairHeight"][0] <= height <= RULES["chairHeight"][1]:
            continue
        for gap in (.025, -min(.12, depth * .25)):
            seats = {}
            for side in (180, 0, 90, -90):
                span, edge = (table.depth, table.width) if side % 180 == 0 else (table.width, table.depth)
                if edge < width or (room.kind == "study" and side % 180):
                    continue
                angle = math.remainder(table.rotation + side, 360)
                distance = (span + depth) / 2 + gap
                x = table.x + math.sin(math.radians(angle)) * distance
                y = table.y - math.cos(math.radians(angle)) * distance
                if max(abs(x), abs(y)) > 60:
                    continue
                seat = Furniture(kind="chair", name=name, auto_name=True, room_id=room.id, placement_surface="floor",
                                 x=x, y=y,
                                 rotation=angle, width=width, depth=depth, height=height, **fields)
                pull = zone(seat, -width/2, -depth/2-.5, width/2, depth/2)
                if free.covers(pull) and not any(sweep.intersects(pull) for _, _, sweep in sweeps):
                    seats[side] = seat
            choices = [(180, 0), (90, -90)] if pairs else []
            choices.extend((side,) for side in seats)
            for sides in choices:
                if not all(side in seats for side in sides):
                    continue
                items = [*plan.items, *(seats[side] for side in sides)]
                proposal = plan.model_copy(update={"items": items})
                if access_signature(proposal, layout, sweeps, wall_spans) != baseline:
                    continue
                if furnishing_issues(proposal, layout, check_sizes=False):
                    continue
                plan.items = items
                note = diagnostic("chair_added", room=room.name, quantity=len(sides), name=name)
                plan.notes = [note, *plan.notes][:20]
                return


def complete_missing_furniture(plan, layout, gaps, assets, *, white, allow_relayout=True, room_intents=None):
    """局部补放核心家具，只有自动白模的紧凑卫浴允许调整盆和花洒。"""

    targets = {gap["room_id"]: gap["kinds"][0] for gap in gaps
               if gap["kinds"] in (["bed"], ["sink"])}
    targets.update({gap["room_id"]: "chair" for gap in gaps if "chair" in gap["kinds"]})
    if white and allow_relayout:
        targets.update({gap["room_id"]: "toilet" for gap in gaps if gap["kinds"] == ["toilet"]})
    if not targets:
        return
    walls = solid_walls(layout)
    sweeps = list(door_sweeps(layout))
    obstacles = [door for _, door in door_clearances(layout)]
    obstacles.extend(sweep for _, _, sweep in sweeps)
    wall_spans = {}
    baseline = access_signature(plan, layout, sweeps, wall_spans)
    for room in layout.rooms:
        use = room_use(room, room_intents or {})
        if use != room.kind:
            room = room.model_copy(update={"kind": use})
        kind = targets.get(room.id)
        if not kind or room.edit_hidden or room.edit_locked or len(plan.items) >= RULES["maxFurniture"]:
            continue
        existing = [item for item in plan.items if item.room_id == room.id]
        if any(item.kind == kind for item in existing):
            continue
        free = Polygon([(p.x, p.y) for p in room.polygon]).difference(walls)
        if kind == "chair":
            complete_seating(plan, layout, room, free, assets, white, sweeps, baseline, wall_spans)
            continue
        if kind == "toilet":
            if room.kind == "bathroom" and not room.edit_locked:
                complete_bathroom(plan, room, layout, free, obstacles, sweeps, baseline, wall_spans)
            continue
        # 优先保留坐便器及其正面净空，空卫生间交给 AI 一起规划。
        toilets = [item for item in existing if item.kind == "toilet" and not item.edit_hidden]
        if kind == "sink" and not toilets:
            continue
        occupied = [footprint(item) for item in plan.items
                    if not item.edit_hidden and item.kind != "rug" and item.elevation < 1.8]
        occupied.extend(zone(i, -.3, i.depth / 2, .3, i.depth / 2 + .55) for i in toilets)
        clear = free.difference(unary_union([*obstacles, *occupied]))
        keys = ["bedDouble", "bedSingle"] if kind == "bed" else ["basin"]
        for item in wall_candidates(room, kind, free, template_sizes(keys, assets, white)):
            if not clear.covers(footprint(item)):
                continue
            if kind == "sink":
                front = zone(item, -.25, item.depth / 2, .25, item.depth / 2 + .55)
                if not free.covers(front) or any(front.intersects(shape) for shape in occupied):
                    continue
            proposed = plan.model_copy(update={"items": [*plan.items, item]})
            warnings = access_signature(proposed, layout, sweeps, wall_spans)
            if warnings != baseline or furnishing_issues(proposed, layout):
                continue
            plan.items.append(item)
            plan.notes = [diagnostic("wall_item_added", room=room.name, item=item.name), *plan.notes][:20]
            break


def fixed_indices(plan, layout):
    fixed_rooms = {room.id for room in layout.rooms if room.edit_hidden or room.edit_locked}
    parents = {item.parent_furniture_id for item in plan.items if item.parent_furniture_id}
    return {i for i, item in enumerate(plan.items)
            if item.edit_hidden or item.edit_locked or item.edit_group or item.room_id in fixed_rooms
            or item.parent_furniture_id or item.edit_id in parents or item.placement_surface == "wall"}


def nearby_table(chair, plan):
    shape = footprint(chair)
    tables = []
    for index, table in enumerate(plan.items):
        if (table.room_id != chair.room_id or table.edit_hidden
                or table.kind not in {"desk", "table"} or table.height < .65):
            continue
        distance = math.hypot(table.x - chair.x, table.y - chair.y)
        gap = shape.distance(footprint(table))
        if distance <= 2 and gap <= .45:
            tables.append((gap, distance, index))
    return min(tables)[2] if tables else None


def furniture_sets(plan, items):
    """关联相邻的配套件，只在本轮规划中使用，不写入用户的编辑分组。"""
    groups = {}
    for index, item, shape in items:
        if item.kind == "chair":
            anchor = nearby_table(item, plan)
        elif item.placement_surface == "countertop":
            anchor = next((i for i, other, surface in items
                           if other.room_id == item.room_id and other.kind in {"desk", "table"}
                           and abs(other.height + other.elevation - item.elevation) < .02
                           and supports_device(other, item, surface, shape)), None)
        elif item.kind in {"nightstand", "coffee_table"}:
            kind, distance = ("bed", .35) if item.kind == "nightstand" else ("sofa", .7)
            nearby = [(surface.distance(shape), i) for i, other, surface in items
                      if other.kind == kind and other.room_id == item.room_id]
            if not nearby:
                continue
            gap, anchor = min(nearby)
            if gap > distance:
                continue
        else:
            continue
        if anchor is not None:
            groups.setdefault(anchor, [anchor]).append(index)
    return {index: group for group in groups.values() for index in group}


def access_candidates(item, *, grouped=False):
    # 柜门贴墙时先就地换朝向，床优先横移，保留床头方向。
    if item.kind in {"cabinet", "shoe_cabinet", "refrigerator", "washing_machine"}:
        yield item.model_copy(update={"rotation": item.rotation % 360 - 180}), diagnostic("furniture_rotate")
    angle = math.radians(item.rotation)
    c, s = math.cos(angle), math.sin(angle)
    directions = [(c, s), (-c, -s)]
    if item.kind != "bed":
        directions.extend([(-s, c), (s, -c)])
    for cm in range(5, 41 if grouped else 31, 5):
        step = cm / 100
        for dx, dy in directions:
            yield item.model_copy(update={
                "x": round(item.x + dx * step, 6),
                "y": round(item.y + dy * step, 6),
            }), diagnostic("furniture_shift", distance=cm)


def moved_set(plan, group, anchor):
    original = plan.items[group[0]]
    dx, dy = anchor.x - original.x, anchor.y - original.y
    moved = {group[0]: anchor}
    for i in group[1:]:
        item = plan.items[i]
        moved[i] = item.model_copy(update={"x": round(item.x + dx, 6), "y": round(item.y + dy, 6)})
    return [(i, item, footprint(item)) for i, item in moved.items()]


def table_options(plan, group):
    """保持桌椅相对朝向和沿桌边的间距，尝试将椅子收进桌下并整体转向。"""
    table = plan.items[group[0]]
    if not any(plan.items[i].kind == "chair" for i in group):
        return
    for turn in (0, 15, -15, 30, -30, 45, -45):
        c, s = math.cos(math.radians(turn)), math.sin(math.radians(turn))
        for tuck in ((0, .18, .33) if turn else (.18, .33)):
            moved = []
            for i in group:
                item = plan.items[i]
                dx, dy = item.x - table.x, item.y - table.y
                if tuck and item.kind == "chair":
                    angle = math.radians(item.rotation)
                    fx, fy = -math.sin(angle), math.cos(angle)
                    # 仅沿朝向桌边的方向推进，已收进桌下的椅子不再多推一遍。
                    side = math.radians(item.rotation - table.rotation)
                    span = table.depth if abs(math.cos(side)) > .707 else table.width
                    gap = -(dx * fx + dy * fy) - (span + item.depth) / 2
                    step = min(.25, max(0, gap + tuck * item.depth))
                    dx, dy = dx + step * fx, dy + step * fy
                candidate = item.model_copy(update={
                    "x": round(table.x + dx * c - dy * s, 6),
                    "y": round(table.y + dx * s + dy * c, 6),
                    "rotation": math.remainder(item.rotation + turn, 360),
                })
                moved.append((i, candidate, footprint(candidate)))
            yield moved, diagnostic("seating_adjustment")


def group_options(plan, group, room, layout, allow_relayout):
    item = plan.items[group[0]]
    for candidate, action in access_candidates(item, grouped=len(group) > 1):
        yield moved_set(plan, group, candidate), action
    if not allow_relayout:
        return
    if item.kind in {"table", "desk"}:
        yield from table_options(plan, group)
    if len(group) == 1 and item.kind in {"refrigerator", "washing_machine"}:
        for turn in (90, -90):
            candidate = item.model_copy(update={"rotation": math.remainder(item.rotation + turn, 360)})
            yield moved_set(plan, group, candidate), diagnostic("appliance_adjustment")
    fridge = item.kind == "refrigerator" and room.kind == "kitchen"
    bedroom = room.kind == "bedroom" and item.kind in {"bed", "cabinet"}
    if len(group) != 1 or not (fridge or bedroom):
        return
    # 微调仍无法开门或通行时，仅为独立落地家具尝试相邻实墙，保留型号与尺寸。

    free = Polygon([(p.x, p.y) for p in room.polygon]).difference(solid_walls(layout))
    sizes = [(item.name, (item.width, item.depth, item.height), {})]
    options = islice(wall_candidates(room, item.kind, free, sizes), 40)
    for position in sorted(options, key=lambda p: math.hypot(p.x - item.x, p.y - item.y)):
        if math.hypot(position.x - item.x, position.y - item.y) > (2.5 if fridge else 1.2):
            break
        candidate = item.model_copy(update={"x": position.x, "y": position.y, "rotation": position.rotation})
        if free.covers(footprint(candidate)) and mounted_on_wall(candidate, layout):
            yield moved_set(plan, group, candidate), diagnostic("furniture_relocate")


def secondary_targets(plan, items, baseline):
    # 衣柜靠墙时，尝试平移挡在柜前的床组；通道受阻时，检查沿途的可移动组合。
    for index, code in sorted(baseline):
        if code == "front_access":
            cabinet = plan.items[index]
            w, d = cabinet.width / 2, cabinet.depth / 2
            front = zone(cabinet, -w+.06, d+.03, w-.06, d+.6)
            for i, item, shape in items:
                if item.kind in {"bed", "nightstand", "table", "chair", "plant", "bench"} and shape.intersects(front):
                    yield i
        elif code == "chair_access":
            area = chair_pullout(plan.items[index])
            for i, item, shape in items:
                if item.kind in {"bench", "plant", "coffee_table", "nightstand"} and shape.intersects(area):
                    yield i
    if any(code in {"door_route", "furniture_route"} for _, code in baseline):
        for i, item, _ in items:
            if item.kind in {"sofa", "table", "desk", "bench", "plant"}:
                yield i


def follow_centered_rug(plan, proposal, group, fixed, room, layout):
    """只随动明确对齐的床尾毯或桌下地毯；地毯放不下时仍优先保证通行。"""
    for i in group:
        anchor = plan.items[i]
        if anchor.kind not in {"bed", "coffee_table", "table"}:
            continue
        angle = math.radians(anchor.rotation)
        for j, rug in enumerate(plan.items):
            if j in fixed or rug.kind != "rug" or rug.room_id != anchor.room_id or rug.elevation > .05:
                continue
            dx, dy = rug.x - anchor.x, rug.y - anchor.y
            lateral = dx * math.cos(angle) + dy * math.sin(angle)
            forward = -dx * math.sin(angle) + dy * math.cos(angle)
            target = anchor.depth / 2 if anchor.kind == "bed" else 0
            if abs(lateral) > .08 or abs(forward - target) > .25:
                continue
            moved = proposal.items[i]
            turn = moved.rotation - anchor.rotation
            c, s = math.cos(math.radians(turn)), math.sin(math.radians(turn))
            candidate = rug.model_copy(update={
                "x": round(moved.x + dx * c - dy * s, 6),
                "y": round(moved.y + dx * s + dy * c, 6),
                "rotation": math.remainder(rug.rotation + turn, 360),
            })
            shape = footprint(candidate)
            if room.covers(shape) and not shape.intersects(walls_at_height(layout, 0, rug.height)):
                proposal.items[j] = candidate
                return True
    return False


def improve_access(plan, layout, *, allow_relayout=True, sweeps=None):
    """只接受消除当前提示、未引入其他问题的局部调整。"""

    if sweeps is None:
        sweeps = list(door_sweeps(layout))
    wall_spans = {}

    def warnings(items):
        return {(issue["index"], issue["code"]) for issue in
                access_issues(plan, layout, sweeps=(), wall_spans=wall_spans, items=items)}

    def still_tight(items, index, tolerance):
        return bool(access_issues(plan, layout, sweeps=(), wall_spans=wall_spans,
                                  only_index=index, items=items, tolerance=tolerance))

    # 门扇提示在界面上定位到门。修复时按实际挡门的家具索引逐件处理，同名也能区分。
    items = access_items(plan)
    blockers = {i for _, blocked in door_blockers(items, sweeps) for i, _ in blocked}
    baseline = warnings(items)
    if not (baseline or blockers) or furnishing_issues(plan, layout, check_sizes=False):
        return []
    rooms = {room.id: room for room in layout.rooms}
    fixed = fixed_indices(plan, layout)
    groups = furniture_sets(plan, items)
    targets = sorted(blockers) + sorted({i for i, code in baseline if code != "door_route"} - blockers)
    targets.extend(secondary_targets(plan, items, baseline))
    tried = set()
    changes = []
    for index in targets:
        group = groups.get(index, [index])
        anchor = group[0]
        item = plan.items[anchor]
        if (anchor in tried or fixed.intersection(group) or item.elevation > .05
                or item.placement_surface == "countertop" or item.room_id not in rooms):
            continue
        blocked = bool(blockers.intersection(group))
        local = {(i, code) for i, code in baseline if i in group and code != "door_route"}
        if not blocked and not baseline:
            continue
        if len(tried) >= 8:
            break
        tried.add(anchor)
        stationary = [row for row in items if row[0] not in group]
        # 一张床可能同时挡住柜门和自身的上下床空间。把移走整组后消失的提示一起评分。
        related = baseline - warnings(stationary) if baseline != local else local
        if not blocked and not related:
            continue
        clearance = {i for i, code in related if code in {"front_access", "chair_access", "bed_access"}}
        best = None
        room = rooms[item.room_id]
        polygon = Polygon([(p.x, p.y) for p in room.polygon])
        for moved, action in group_options(plan, group, room, layout, allow_relayout):
            if any(not polygon.covers(shape) for _, _, shape in moved):
                continue
            if any(door_blockers(moved, sweeps, tolerance=.0001)):
                continue
            trial = stationary + moved
            if not blocked and len(clearance) == len(related) and all(still_tight(trial, i, .025) for i in clearance):
                continue
            if any(furniture_collision(changed, shape, other, obstacle)
                   for _, changed, shape in moved for _, other, obstacle in stationary):
                continue
            # 提示容忍少量擦边，但实际选位时优先腾出完整的拉椅、开柜和上下床空间。
            tight = sum(still_tight(trial, i, .0001) for i in clearance)
            remaining = warnings(trial)
            if not remaining <= baseline or (not blocked and related <= remaining):
                continue
            score = (len(remaining), tight)
            if best and score >= best[0]:
                continue
            proposal = plan.model_copy(update={"items": list(plan.items)})
            for i, changed, _ in moved:
                proposal.items[i] = changed
            if furnishing_issues(proposal, layout, check_sizes=False):
                continue
            # 按位移从小到大搜索，优先消除更多冲突，同分取移动最少的组合。
            best = score, remaining, proposal, trial, action
            if not tight and not remaining.intersection(related):
                break
        if best:
            _, baseline, proposal, items, action = best
            rug_moved = follow_centered_rug(plan, proposal, group, fixed, polygon, layout)
            plan.items = proposal.items
            reason = diagnostic("adjustment_door") if blocked else diagnostic("adjustment_access")
            label = item.name or item.kind
            count = len(group) + int(rug_moved)
            if count > 1:
                label = diagnostic("adjustment_group", label=label, quantity=count)
            changes.append(diagnostic("adjustment_summary", label=label, action=action, reason=reason))
    return changes
