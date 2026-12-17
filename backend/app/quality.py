"""Geometric checks and conservative finishing for generated design proposals."""

import math

from shapely.geometry import LineString, Point, Polygon
from shapely.ops import unary_union

from .architecture import structure_issues
from .furnishing_quality import functional_gaps, supports_device
from .placement_geometry import walls_at_height
from .schemas import LightFixture, validate_furnishing
from .shower_layout import SHOWER_KINDS, entrance
from .shower_layout import placement_issues as shower_issues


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


def furnishing_issues(plan, layout, *, check_sizes=True):
    """Return specific repair feedback, allowing intentional rugs and tucked chairs."""
    plan = plan.model_copy(
        update={"items": [i for i in plan.items if not i.edit_hidden]}
    )
    layout = layout.model_copy(
        update={
            "walls": [w for w in layout.walls if not w.edit_hidden],
            "openings": [
                o
                for o in layout.openings
                if not o.edit_hidden
                and any(w.id == o.wall_id and not w.edit_hidden for w in layout.walls)
            ],
        }
    )
    issues = []
    solids, doors = solid_walls(layout), door_clearances(layout, with_height=True)
    footprints = [footprint(item) for item in plan.items]
    wall_spans = {}
    for i, (item, shape) in enumerate(zip(plan.items, footprints)):
        label = item.name or f"{item.room_id}/{item.kind}"
        if item.placement_surface == "countertop" and not any(
            abs(other.elevation + other.height - item.elevation) < 0.02
            and supports_device(other, item, footprints[j], shape)
            for j, other in enumerate(plan.items)
            if j != i
        ):
            issues.append(f"{label} 缺少可用台面支撑，请检查位置和离地高度")
        issues.extend(shower_issues(item, layout))
        if item.kind in SHOWER_KINDS:
            access = entrance(item)
            if access.intersection(solids).area > 0.012 or any(
                j != i
                and other.kind != "rug"
                and other.elevation < 1.8
                and access.intersection(other_shape).area > 0.025
                for j, (other, other_shape) in enumerate(zip(plan.items, footprints))
            ):
                issues.append(f"{label} 入口受阻，请在正面留出至少 0.55 米通行空间")
        if item.kind != "rug":
            span = (item.elevation, item.elevation + item.height)
            if span not in wall_spans:
                wall_spans[span] = walls_at_height(layout, *span)
            if shape.intersection(wall_spans[span]).area > 1e-6:
                issues.append(f"{label} 与实体墙体相交，请移动到室内净空区域")
            for wall_id, door, bottom, top in doors:
                if (
                    min(item.elevation + item.height, top)
                    > max(item.elevation, bottom) + 1e-6
                    and shape.intersection(door).area > 0.035
                ):
                    issues.append(
                        f"{label} 阻挡 {wall_id} 门口，请留出至少 0.45 米通行区"
                    )
        for other, other_shape in zip(plan.items[:i], footprints[:i]):
            if (
                min(item.elevation + item.height, other.elevation + other.height)
                <= max(item.elevation, other.elevation) + 1e-6
            ):
                continue
            if "rug" in {item.kind, other.kind}:
                continue
            if excessive_overlap(item, shape, other, other_shape):
                issues.append(f"{label} 与 {other.name or other.kind} 重叠，请调整位置")
        # 局部调整保留既有尺寸。旧方案中的短床提示仍写入交付报告，避免阻塞其他房间的摆放。
        if not check_sizes:
            continue
        if item.kind == "bed":
            # 明确标注的儿童短床和带护栏的婴儿床按各自尺度检查。
            if item.white_template == "crib" or "婴儿床" in item.name:
                if item.width < 0.55 or item.depth < 0.9:
                    issues.append(f"{label} 婴儿床尺寸偏小，请核对原图比例")
            elif "儿童短床" in item.name or "儿童床" in item.name:
                if item.width < 0.7 or item.depth < 1.4:
                    issues.append(f"{label} 儿童床尺寸偏小，请核对原图比例")
            elif item.width < 0.85 or item.depth < 1.8:
                issues.append(f"{label} 尺寸不符合床的基本使用要求（宽 ≥ 0.85、长 ≥ 1.8 米）")
        if item.kind == "chair" and not 0.65 <= item.height <= 1.2:
            issues.append(f"{label} 高度不合理，请使用正常座椅尺寸")
    return list(dict.fromkeys(issues))


def validate_generated_furnishing(plan, layout):
    from .schemas import validate_furnishing

    validate_furnishing(plan, layout)
    issues = furnishing_issues(plan, layout)
    if issues:
        raise ValueError("；".join(issues[:12]))
    return plan


def prepare_generated_furnishing(plan, layout, *, assets=None, fixed_items=(), preserve_rooms=False):
    """Fit generated furniture locally without changing any confirmed structure.

    This is deliberately not used for manual edits. Missing space omits only the
    affected item with a visible note, rather than failing the entire house.
    """
    from .furnishing_quality import (
        mounted_on_wall,
        normalize_catalog_sizes,
    )
    from .usability import plant_clearances

    assets = assets or {}
    result = normalize_catalog_sizes(plan, assets)
    for item in result.items:
        item.panorama_asset = None
        item.size_reference = None  # AI 生成不等于用户核实过商品尺寸。
    rooms = {room.id: room for room in layout.rooms}
    polygons = {
        key: Polygon([(p.x, p.y) for p in room.polygon])
        for key, room in rooms.items()
    }
    shapes = {key: polygon.buffer(1e-6) for key, polygon in polygons.items()}
    solids, doors = solid_walls(layout), door_clearances(layout, with_height=True)
    # 补充阶段以已通过检查的家具作为不可移动障碍物。
    accepted = [(item, footprint(item)) for item in fixed_items]
    fitted = {}
    notes = []
    wall_cache = {}
    plant_zones = {}

    def usable(item):
        shape = footprint(item)
        surface = item.placement_surface
        if item.kind == "plant" and surface in {None, "floor"} and item.elevation <= .05:
            # 床和椅子已优先落位，按最终朝向检查每个候选盆栽位置。
            if item.room_id not in plant_zones:
                plant_zones[item.room_id] = tuple(plant_clearances(accepted, item.room_id))
            if any(shape.intersects(area) and shape.intersection(area).area > .0001
                   for area in plant_zones[item.room_id]):
                return False
        if surface == "wall" and not mounted_on_wall(item, layout):
            return False
        if surface == "countertop":
            # 桌柜避让门窗后，以实际落位的台面校准本次候选设备。
            heights = [
                other.elevation + other.height
                for other, other_shape in accepted
                if supports_device(other, item, other_shape, shape)
            ]
            if not heights:
                return False
            item.elevation = round(min(heights, key=lambda h: abs(h - item.elevation)), 6)
        if shower_issues(item, layout):
            return False
        if (
            item.kind in SHOWER_KINDS
            and entrance(item).intersection(solids).area > 0.012
        ):
            return False
        if not shapes[item.room_id].covers(shape):
            return False
        if not (-60 <= item.x <= 60 and -60 <= item.y <= 60):
            return False
        if item.kind != "rug":
            span = (item.elevation, item.elevation + item.height)
            if span not in wall_cache:
                wall_cache[span] = walls_at_height(layout, *span)
            if shape.intersection(wall_cache[span]).area > 1e-6:
                return False
            if any(
                min(item.elevation + item.height, top)
                > max(item.elevation, bottom) + 1e-6
                and shape.intersection(door).area > 0.035
                for _, door, bottom, top in doors
            ):
                return False
        for other, other_shape in accepted:
            if (
                item.kind in SHOWER_KINDS
                and other.kind != "rug"
                and other.elevation < 1.8
                and entrance(item).intersection(other_shape).area > 0.025
            ):
                return False
            if other.kind in SHOWER_KINDS and item.kind != "rug" and item.elevation < 1.8 and entrance(other).intersection(shape).area > .025:
                return False
            if min(item.elevation + item.height, other.elevation + other.height) <= max(item.elevation, other.elevation) + 1e-6:
                continue
            if "rug" in {item.kind, other.kind}:
                continue
            if excessive_overlap(item, shape, other, other_shape):
                return False
        return True

    # Preserve major furniture before trying to place chairs and decorations.
    priority = {kind: index for index, kind in enumerate([
        "counter", "bed", "sofa", "cabinet", "shower", "shower_walk_in", "shower_open", "bathtub", "toilet",
        "sink", "refrigerator", "table", "desk", "armchair", "chair",
    ])}
    def placement_priority(pair):
        item = pair[1]
        if item.kind in {"plant", "rug"}:
            return len(priority) + 2
        if item.placement_surface == "countertop" or item.kind == "model":
            return len(priority) + 1
        return priority.get(item.kind, len(priority))

    offsets = []
    for distance in (0.025, 0.05, 0.1, 0.15, 0.2, 0.25):
        offsets.extend((dx * distance, dy * distance)
                       for dx, dy in ((1, 0), (-1, 0), (0, 1), (0, -1)))
        offsets.extend((dx * distance / math.sqrt(2), dy * distance / math.sqrt(2))
                       for dx, dy in ((1, 1), (1, -1), (-1, 1), (-1, -1)))
    room_bounds = {}

    def positions(item):
        # 台面设备的安装高度会在 usable 中调整，每次尝试都使用原来的参考高度。
        yield item.model_copy() if item.placement_surface == "countertop" else item
        # 两面墙的越界量常常不同，先分别校正两个方向，保留原尺寸和朝向。
        # 外接框只给出候选位移，凹角、斜墙和障碍物仍由 usable 按实际轮廓复核。
        if item.room_id not in room_bounds:
            room_bounds[item.room_id] = polygons[item.room_id].difference(solids).bounds
        left, top, right, bottom = room_bounds[item.room_id]
        x0, y0, x1, y1 = footprint(item).bounds
        dx = max(left - x0, 0) + min(right - x1, 0)
        dy = max(top - y0, 0) + min(bottom - y1, 0)
        moves = [(dx, dy), *offsets] if 0 < math.hypot(dx, dy) <= .25 + 1e-9 else offsets
        for dx, dy in moves:
            yield item.model_copy(update={
                "x": round(item.x + dx, 6) if dx else item.x,
                "y": round(item.y + dy, 6) if dy else item.y,
            })

    for index, original in sorted(enumerate(result.items), key=placement_priority):
        item = original.model_copy(deep=True)
        label = item.name or item.kind
        if not preserve_rooms and (item.room_id not in rooms or not shapes[item.room_id].covers(Point(item.x, item.y))):
            room_id = next((key for key, shape in shapes.items() if shape.covers(Point(item.x, item.y))), None)
            if room_id and room_id != item.room_id:
                item.room_id = room_id
                notes.append(f"已将{label}归属到{rooms[room_id].name}，保留原位置")
        placed = None
        scales = (1,) if item.asset_id or item.kind == "model" else (1, 0.95, 0.9)
        for scale in scales:
            if min(item.width * scale, item.depth * scale) < 0.1:
                continue
            if item.kind == "bed" and scale < 1 and (
                item.width * scale < .85 or item.depth * scale < 1.8
            ):
                continue
            # 紧凑白模再缩一轮会挤入淋浴入口，交给同室洁具重排。
            if item.white_template == "toilet" and scale < 1 and (
                item.width * scale < .36 or item.depth * scale < .55
            ):
                continue
            if item.kind in SHOWER_KINDS or item.placement_surface == "wall":
                angles = (0, 90, -90, 180)
            elif item.kind == "bed":
                angles = (0, 90, -90)
            else:
                angles = (0,)
            if item.room_id not in shapes:
                break
            for angle in angles:
                oriented = item.model_copy(update={
                    "width": item.width * scale, "depth": item.depth * scale,
                    "rotation": (item.rotation + angle + 180) % 360 - 180 if angle else item.rotation,
                })
                placed = next((candidate for candidate in positions(oriented) if usable(candidate)), None)
                if placed:
                    break
            if placed:
                break
        if placed:
            fitted[index] = placed
            accepted.append((placed, footprint(placed)))
            if placed.model_dump() != item.model_dump():
                notes.append(f"已微调{label}的位置、尺寸或朝向，避让墙体、门窗及相邻家具（平移不超过 0.25 米，缩小不超过 10%）")
        else:
            reason = "局部空间不足或缺少合适的安装支撑 / 入口" if item.kind in SHOWER_KINDS or item.placement_surface in {"wall", "countertop"} else "局部空间不足"
            notes.append(f"暂未放置{label}：{reason}，已保留完整户型，可在人工设计中补充")
    result.items = [fitted[index] for index in sorted(fitted)]
    validate_furnishing(result, layout)
    # Unusual furniture dimensions are advice, not a reason to discard a house.
    advice = furnishing_issues(result, layout)
    combined = list(dict.fromkeys([*notes, *advice, *result.notes]))
    result.notes = combined if len(combined) <= 20 else [*combined[:19], f"另有 {len(combined) - 19} 条家具调整记录，请检查家具布置"]
    return result


def finish_design(layout, plan, *, automatic=True, requirements=""):
    """Add editable lighting and face chairs toward nearby tables; preserve manual work."""
    from .usability import (
        access_issues,
        door_sweeps,
        fixed_indices,
        improve_access,
        nearby_table,
    )

    layout, plan = layout.model_copy(deep=True), plan.model_copy(deep=True)
    changes = []
    if automatic:
        walls = solid_walls(layout)
        fixed = fixed_indices(plan, layout)
        for index, item in enumerate(plan.items):
            if index in fixed:
                continue
            if item.kind != "counter" or item.depth <= 0.8 or item.width >= 0.8:
                continue
            # Some plans encode an east/west cabinet as an excessively deep north/
            # south cabinet. Swap its local axes without changing its footprint.
            candidates = [
                (item.rotation + delta + 180) % 360 - 180 for delta in [-90, 90]
            ]

            def back_distance(angle, item=item):
                a = math.radians(angle)
                return Point(
                    item.x + math.sin(a) * item.width / 2,
                    item.y - math.cos(a) * item.width / 2,
                ).distance(walls)

            item.rotation = min(candidates, key=back_distance)
            item.width, item.depth = item.depth, item.width
            changes.append(
                f"{item.name or '厨房地柜'} 校正局部宽深与柜门朝向，保留占地"
            )
        previous_issues = None
        for index, chair in enumerate(plan.items):
            if chair.kind != "chair" or index in fixed:
                continue
            table_index = nearby_table(chair, plan)
            if table_index is None:
                continue
            table = plan.items[table_index]
            # Face the nearest table edge rather than fanning every chair toward
            # the table's centre. The table itself may be rotated.
            a = math.radians(table.rotation)
            c, s = math.cos(a), math.sin(a)
            dx, dy = chair.x - table.x, chair.y - table.y
            lx, ly = dx * c + dy * s, -dx * s + dy * c
            fx, fy = (
                (-math.copysign(1, lx), 0)
                if abs(lx) / table.width > abs(ly) / table.depth
                else (0, -math.copysign(1, ly))
            )
            angle = math.degrees(math.atan2(-(fx * c - fy * s), fx * s + fy * c))
            if table.white_template == "roundTable":
                angle = math.degrees(math.atan2(dx, -dy))
            if abs(math.remainder(angle - chair.rotation, 360)) < .005:
                continue
            candidate = chair.model_copy(update={"rotation": round(angle, 2)})
            room = next(r for r in layout.rooms if r.id == chair.room_id)
            if (
                not Polygon([(p.x, p.y) for p in room.polygon])
                .buffer(1e-6)
                .covers(footprint(candidate))
            ):
                continue
            original = chair.rotation
            if previous_issues is None:
                previous_issues = set(furnishing_issues(plan, layout))
            chair.rotation = candidate.rotation
            current_issues = set(furnishing_issues(plan, layout))
            if current_issues - previous_issues:
                chair.rotation = original
            else:
                previous_issues = current_issues
                if abs(math.remainder(original - chair.rotation, 360)) > 1:
                    changes.append(f"{chair.name or '餐椅'} 朝向桌面")
        for room in layout.rooms:
            polygon = Polygon([(p.x, p.y) for p in room.polygon])
            if len(layout.lights) >= 12 or any(
                polygon.covers(Point(l.x, l.y)) and l.kind in {"ceiling", "pendant", "downlight", "bulb"} for l in layout.lights
            ):
                continue
            if room.kind in {"other", "balcony"} or polygon.area < 1:
                continue
            # 栏板、窗台矮墙不能当作室内层高，否则全屋吊灯会落到人腰部。
            nearby = [w.height for w in layout.walls if w.height >= 2.0
                      and polygon.boundary.distance(LineString([(w.start.x, w.start.y), (w.end.x, w.end.y)])) < .2]
            ceiling = min(nearby, default=2.7)
            # 以灯具外廓（吸顶灯半径 28 cm）选择净空，而非只验证中心点。
            free = polygon.difference(walls_at_height(layout, ceiling - .15, ceiling))
            safe = free.buffer(-.30)
            kind = "ceiling"
            if safe.is_empty:
                safe = free.buffer(-.10)
                kind = "downlight"
            if safe.is_empty:
                changes.append(f"{room.name}顶部净空不足，未强行放置主灯")
                continue
            regions = [safe] if safe.geom_type == "Polygon" else list(safe.geoms)
            region = max(regions, key=lambda part: part.area)
            point = polygon.centroid if region.covers(polygon.centroid) else region.representative_point()
            used = {light.id for light in layout.lights}
            identifier = f"auto_{len(layout.lights) + 1}"
            while identifier in used:
                identifier += "_"
            layout.lights.append(
                LightFixture(
                    id=identifier,
                    name=f"{room.name}主灯",
                    kind=kind,
                    x=round(point.x, 3),
                    y=round(point.y, 3),
                    elevation=max(0.5, ceiling - 0.12),
                    lumens=min(2400, max(500, round(polygon.area * 160))),
                    temperature=4000
                    if room.kind in {"kitchen", "bathroom", "study"}
                    else 3000,
                )
            )
            changes.append(f"为{room.name}配置可编辑主灯")
    sweeps = list(door_sweeps(layout))
    if automatic:
        changes.extend(improve_access(plan, layout, allow_relayout=not requirements.strip(), sweeps=sweeps))
        from .lighting_quality import add_task_lighting
        changes.extend(add_task_lighting(layout, plan))
    access = access_issues(plan, layout, sweeps=sweeps)
    report = {
        "version": 1,
        "changes": changes,
        "issues": furnishing_issues(plan, layout) + structure_issues(layout) + [issue["text"] for issue in access],
        "access_issues": access,
        "room_count": len(layout.rooms),
        "wall_count": len(layout.walls),
        "opening_count": len(layout.openings),
        "furniture_count": len(plan.items),
        "light_count": len(layout.lights),
        "scale_note": layout.scale_note,
        "functional_gaps": functional_gaps(layout, plan, requirements),
    }
    return layout, plan, report
