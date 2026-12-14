"""通行检查与自动方案的局部优化。人工保存只检查。"""
import math
from itertools import islice, pairwise, product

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


def access_issues(plan, layout, *, sweeps=None, wall_spans=None, only_index=None):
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
        names = "、".join(name for _, name in blocked[:3])
        warn("door_swing", f"门 {index+1} 的开启范围可能碰到{names}，建议检查开门方向或家具位置", "openings", index)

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
                yield Furniture(room_id=room.id, name=name, kind=kind, x=cx, y=cy,
                                width=width, depth=depth, height=height, placement_surface="floor",
                                rotation=math.degrees(math.atan2(s, c)), **fields)


def bathroom_options(item, room, free, layout, children):
    """仅允许自动白模沿原安装面小幅调整，保留安装高度和朝向。"""
    from .furnishing_quality import mounted_on_wall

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
    from .furnishing_quality import mounted_on_wall
    from .quality import furnishing_issues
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
    sizes = [("坐便器", WHITE_FURNITURE["toilet"]["size"], {"white_template": "toilet"}),
             ("紧凑坐便器", (.4, .58, .75), {"white_template": "toilet"})]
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
            if access_issues(proposed, layout, sweeps=sweeps, wall_spans=wall_spans) != baseline:
                continue
            plan.items = items
            action = "调整洁具布局并" if cost(group) else ""
            plan.notes = [f"已在{room.name}{action}补放{toilet.name}。", *plan.notes][:20]
            return


def complete_missing_furniture(plan, layout, gaps, assets, *, white, allow_relayout=True):
    """局部补放核心家具，只有自动白模的紧凑卫浴允许调整盆和花洒。"""
    from .quality import door_clearances, furnishing_issues, solid_walls

    targets = {gap["room_id"]: gap["kinds"][0] for gap in gaps
               if gap["kinds"] in (["bed"], ["sink"])}
    if white and allow_relayout:
        targets.update({gap["room_id"]: "toilet" for gap in gaps if gap["kinds"] == ["toilet"]})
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
        free = Polygon([(p.x, p.y) for p in room.polygon]).difference(walls)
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
        return {(issue["index"], issue["code"])
                for issue in access_issues(proposal, layout, sweeps=(), wall_spans=wall_spans)}

    # 门扇提示在界面上定位到门。修复时按实际挡门的家具索引逐件处理，同名也能区分。
    blockers = {i for _, blocked in door_blockers(access_items(plan), sweeps) for i, _ in blocked}
    baseline = warnings(plan)
    targets = sorted(blockers) + sorted({i for i, _ in baseline} - blockers)
    if not targets or furnishing_issues(plan, layout):
        return []
    rooms = {room.id: Polygon([(p.x, p.y) for p in room.polygon]) for room in layout.rooms}
    children = {item.parent_furniture_id for item in plan.items if item.parent_furniture_id}
    changes = []
    for index in targets[:8]:
        item = plan.items[index]
        if (item.edit_locked or item.edit_hidden or item.edit_group or item.parent_furniture_id or item.edit_id in children
                or item.elevation > .05 or item.placement_surface in {"wall", "countertop"}
                or item.room_id not in rooms):
            continue
        if index not in blockers and not any(i == index for i, _ in baseline):
            continue
        proposal = plan.model_copy(update={"items": list(plan.items)})
        for candidate, action in access_candidates(item):
            shape = footprint(candidate)
            if not rooms[item.room_id].covers(shape):
                continue
            # 只动这一件，其他门扇冲突不受影响。对已外扩 2.5 cm 的轨迹仅容许 1 cm² 的边缘擦碰。
            if any(door_blockers([(index, candidate, shape)], sweeps, tolerance=.0001)):
                continue
            proposal.items[index] = candidate
            if access_issues(proposal, layout, sweeps=(), wall_spans=wall_spans, only_index=index):
                continue
            remaining = warnings(proposal)
            if not remaining <= baseline:
                continue
            if furnishing_issues(proposal, layout):
                continue
            plan.items[index] = candidate
            baseline = remaining
            reason = "避让门扇开启范围" if index in blockers else "为使用空间留出余量"
            changes.append(f"{item.name or item.kind}{action}，{reason}")
            break
    return changes
