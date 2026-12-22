"""Read-only furnishing checks shared by manual editing and automatic planning."""

from ..furnishing_quality import supports_device
from ..placement_geometry import (
    door_clearances,
    excessive_overlap,
    footprint,
    solid_walls,
    walls_at_height,
)
from ..shower_layout import SHOWER_KINDS, entrance
from ..shower_layout import placement_issues as shower_issues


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
                issues.append(
                    f"{label} 尺寸不符合床的基本使用要求（宽 ≥ 0.85、长 ≥ 1.8 米）"
                )
        if item.kind == "chair" and not 0.65 <= item.height <= 1.2:
            issues.append(f"{label} 高度不合理，请使用正常座椅尺寸")
    return list(dict.fromkeys(issues))
