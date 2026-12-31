"""Read-only furnishing checks shared by manual editing and automatic planning."""

from ..furnishing_quality import supports_device
from ..placement_geometry import (
    blocked_doors,
    door_clearances,
    footprint,
    furniture_collision,
    solid_walls,
    walls_at_height,
)
from ..public_errors import diagnostic
from ..shower_layout import SHOWER_KINDS, entrance
from ..shower_layout import placement_issues as shower_issues
from .rules import RULES, bed_minimum


def blocks_shower(access, other, shape):
    return (
        other.kind != "rug"
        and other.elevation < RULES["showerClearHeight"]
        and access.intersection(shape).area > RULES["showerObstacleArea"]
    )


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
            issues.append(diagnostic("furniture_countertop_support", label=label))
        issues.extend(shower_issues(item, layout))
        if item.kind in SHOWER_KINDS:
            access = entrance(item)
            if access.intersection(solids).area > RULES["showerWallArea"] or any(
                j != i and blocks_shower(access, other, other_shape)
                for j, (other, other_shape) in enumerate(zip(plan.items, footprints))
            ):
                issues.append(diagnostic("furniture_entrance_blocked", label=label))
        if item.kind != "rug":
            span = (item.elevation, item.elevation + item.height)
            if span not in wall_spans:
                wall_spans[span] = walls_at_height(layout, *span)
            if shape.intersection(wall_spans[span]).area > 1e-6:
                issues.append(diagnostic("furniture_wall_collision", label=label))
            for wall_id in blocked_doors(item, shape, doors):
                issues.append(
                    diagnostic("furniture_door_clearance", label=label, wall=wall_id, distance=RULES['doorClearance'])
                )
        for other, other_shape in zip(plan.items[:i], footprints[:i]):
            if furniture_collision(item, shape, other, other_shape):
                issues.append(diagnostic("furniture_overlap", label=label, other=other.name or other.kind))
        # 局部调整保留既有尺寸。旧方案中的短床提示仍写入交付报告，避免阻塞其他房间的摆放。
        if not check_sizes:
            continue
        if item.kind == "bed":
            width, depth = bed_minimum(item)
            if item.width < width or item.depth < depth:
                issues.append(
                    diagnostic("bed_size", label=label, width=width, depth=depth)
                )
        if (
            item.kind == "chair"
            and not RULES["chairHeight"][0] <= item.height <= RULES["chairHeight"][1]
        ):
            issues.append(diagnostic("chair_height", label=label))
    return list(dict.fromkeys(issues))
