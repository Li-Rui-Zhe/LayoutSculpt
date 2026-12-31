"""Geometric checks and conservative finishing for generated design proposals."""

import math

from shapely.geometry import LineString, Point, Polygon

from .architecture import visible_document, visible_structure_issues
from .furnishing_quality import (
    allow_local_changes,
    functional_gaps,
    room_use,
    supports_device,
)
from .lighting_quality import (
    add_task_lighting,
    generated_light_id,
    generated_light_name,
)
from .placement_geometry import (
    blocked_doors,
    door_clearances,
    footprint,
    furniture_collision,
    solid_walls,
    walls_at_height,
)
from .public_errors import diagnostic, diagnostic_language, unique_messages
from .schemas import LightFixture, validate_furnishing
from .shower_layout import SHOWER_KINDS, entrance
from .shower_layout import placement_issues as shower_issues
from .spatial.constraints import blocks_shower, furnishing_issues
from .spatial.rules import RULES, bed_minimum
from .usability import (
    access_issues,
    door_sweeps,
    fixed_indices,
    improve_access,
    nearby_table,
    plant_clearances,
)
from .white_furniture import furniture_template


def validate_generated_furnishing(plan, layout):
    validate_furnishing(plan, layout)
    issues = furnishing_issues(plan, layout)
    if issues:
        separator = "；" if diagnostic_language.get() == "zh" else " "
        raise ValueError(separator.join(issues[:12]))
    return plan


def prepare_generated_furnishing(
    plan, layout, *, assets=None, fixed_items=(), preserve_rooms=False, room_intents=None, omissions=None,
):
    """Fit generated furniture locally without changing any confirmed structure.

    This is deliberately not used for manual edits. Missing space omits only the
    affected item with a visible note, rather than failing the entire house.
    """
    from .furnishing_quality import (
        mounted_on_wall,
        normalize_catalog_sizes,
    )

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
                if supports_device(other, item, other_shape, shape, assets=assets)
            ]
            if not heights:
                return False
            item.elevation = round(min(heights, key=lambda h: abs(h - item.elevation)), 6)
        if shower_issues(item, layout):
            return False
        if (
            item.kind in SHOWER_KINDS
            and entrance(item).intersection(solids).area > RULES["showerWallArea"]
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
            if any(blocked_doors(item, shape, doors)):
                return False
        for other, other_shape in accepted:
            if item.kind in SHOWER_KINDS and blocks_shower(entrance(item), other, other_shape):
                return False
            if other.kind in SHOWER_KINDS and blocks_shower(entrance(other), item, shape):
                return False
            if furniture_collision(item, shape, other, other_shape):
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
                notes.append(diagnostic("furniture_reassigned", label=label, room=rooms[room_id].name))
        # 纠正房间归属后再检查排除项，避免丢弃的物件占用其他家具的位置。
        intent = (room_intents or {}).get(item.room_id)
        if intent and item.kind in intent.excluded_furniture:
            continue
        placed = None
        scales = (1,) if item.asset_id or item.kind == "model" else (1, 0.95, 0.9)
        for scale in scales:
            if min(item.width * scale, item.depth * scale) < RULES["minSpan"]:
                continue
            if item.kind == "bed" and scale < 1:
                width, depth = bed_minimum(item)
                if item.width * scale < width or item.depth * scale < depth:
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
                notes.append(diagnostic("furniture_adjusted", label=label))
        else:
            needs_support = item.kind in SHOWER_KINDS or item.placement_surface in {"wall", "countertop"}
            reason = diagnostic("furniture_support_constraint" if needs_support else "furniture_space_constraint")
            message = diagnostic("furniture_omitted", label=label, reason=reason)
            if omissions is None:
                notes.append(message)
            else:
                omissions.append((item.room_id, item.kind, message))
    result.items = [fitted[index] for index in sorted(fitted)]
    validate_furnishing(result, layout)
    # Unusual furniture dimensions are advice, not a reason to discard a house.
    advice = furnishing_issues(result, layout)
    combined = unique_messages([*notes, *advice, *result.notes])
    if len(combined) > 20:
        combined = [*combined[:19], diagnostic("adjustments_more", quantity=len(combined) - 19)]
    result.notes = combined
    return result


def finish_design(layout, plan, *, automatic=True, requirements="", intent=None):
    """Add editable lighting and face chairs toward nearby tables; preserve manual work."""
    layout, plan = layout.model_copy(deep=True), plan.model_copy(deep=True)
    room_intents = intent.by_room(layout) if intent else {}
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
                diagnostic("cabinet_adjusted", label=item.name or diagnostic("cabinet_label"))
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
            if furniture_template(table) == "roundTable":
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
                    label = chair.name or diagnostic("dining_chair_label")
                    changes.append(diagnostic("chair_facing_table", label=label))
        for room in layout.rooms:
            use = room_use(room, room_intents)
            polygon = Polygon([(p.x, p.y) for p in room.polygon])
            if len(layout.lights) >= RULES["maxLights"] or any(
                polygon.covers(Point(l.x, l.y)) and l.kind in {"ceiling", "pendant", "downlight", "bulb"} for l in layout.lights
            ):
                continue
            if use in {"other", "balcony"} or polygon.area < 1:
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
                changes.append(diagnostic("light_no_clearance", room=room.name))
                continue
            regions = [safe] if safe.geom_type == "Polygon" else list(safe.geoms)
            region = max(regions, key=lambda part: part.area)
            point = polygon.centroid if region.covers(polygon.centroid) else region.representative_point()
            layout.lights.append(
                LightFixture(
                    id=generated_light_id(layout, "auto"),
                    name=generated_light_name(room.name, diagnostic("light_main_suffix")),
                    kind=kind,
                    x=round(point.x, 3),
                    y=round(point.y, 3),
                    elevation=max(0.5, ceiling - 0.12),
                    lumens=min(2400, max(500, round(polygon.area * 160))),
                    temperature=4000
                    if use in {"kitchen", "bathroom", "shower_room", "study"}
                    else 3000,
                )
            )
            changes.append(diagnostic("light_added", room=room.name))
    sweeps = list(door_sweeps(layout))
    if automatic:
        allow_relayout = allow_local_changes(intent, requirements)
        changes.extend(improve_access(plan, layout, allow_relayout=allow_relayout, sweeps=sweeps))
        changes.extend(add_task_lighting(layout, plan, room_intents))
    access = access_issues(plan, layout, sweeps=sweeps)
    visible = visible_document(layout.model_dump())
    report = {
        "version": 1,
        "changes": changes,
        "issues": furnishing_issues(plan, layout) + visible_structure_issues(visible) + [issue["text"] for issue in access],
        "access_issues": access,
        "room_count": len(visible["rooms"]),
        "wall_count": len(visible["walls"]),
        "opening_count": len(visible["openings"]),
        "furniture_count": sum(not item.edit_hidden for item in plan.items),
        "light_count": len(visible["lights"]),
        "scale_note": layout.scale_note,
        "functional_gaps": functional_gaps(layout, plan, room_intents),
    }
    return layout, plan, report
