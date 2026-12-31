"""生成专用的实物比例、安装依附与功能检查；不作用于人工编辑。"""

import itertools
import json
import math
from collections import defaultdict
from pathlib import Path
from statistics import median
from typing import NamedTuple

from shapely.affinity import rotate, translate
from shapely.geometry import LineString, Polygon, box

from .placement_geometry import walls_at_height
from .public_errors import diagnostic, diagnostic_language, unique_messages
from .report_labels import template_name
from .schemas import FurnitureKind, RoomKind
from .spatial.rules import RULES
from .white_furniture import FURNITURE_USES, WHITE_FURNITURE, furniture_template


def normalize_catalog_sizes(plan, assets):
    result = plan.model_copy(deep=True)
    notes = []
    for item in result.items:
        asset = assets.get(item.asset_id, {})
        item.auto_name = item.kind != "custom" and (
            not item.asset_id or asset.get("source") == "builtin"
        )
        if asset and not item.auto_name and asset.get("name"):
            item.name = asset["name"][:60]
        if item.asset_id and asset:
            use_id = asset.get("catalog_kind")
            item.use_id = use_id if use_id in FURNITURE_USES else None
        size = asset.get("dimensions")
        surface = asset.get("placement_surface")
        if item.white_template:
            asset = WHITE_FURNITURE[item.white_template]
            surface = asset.get("placement_surface", "floor")
            if not item.name:
                item.name = template_name(item.white_template, diagnostic_language.get())
            # 通用家具按户型伸缩。设备保留比例，圆桌按短边收圆，避免侵占过道。
            if item.white_template in {"roundTable", "roundCoffee"}:
                item.width = item.depth = min(item.width, item.depth)
            if item.kind == "model":
                size = asset["size"]
        item.placement_surface = surface
        if surface == "wall" and item.elevation < 0.3:
            item.elevation = asset.get("default_elevation", 1.5)
            notes.append(diagnostic("wall_mount_height", label=item.name or item.kind))
        elif (
            surface == "floor"
            and item.elevation > 0.05
            and item.kind not in {"wall_television"}
        ):
            item.elevation = 0
            notes.append(diagnostic("floor_height", label=item.name or item.kind))
        if not size:
            continue
        ratios = [
            getattr(item, field) / expected
            for field, expected in zip(("width", "depth", "height"), size)
        ]
        # 小幅等比调整允许表现相近型号；禁止把宽柜压成窄柜或床垫拉成薄片。
        scale = min(1.05, max(0.95, median(ratios)))
        if max(ratios) - min(ratios) > 0.08 or min(ratios) < 0.9 or max(ratios) > 1.1:
            scale = 1.0
        scale = min(scale, RULES["maxSpan"] / max(size[:2]), RULES["maxHeight"] / size[2])
        scale = max(scale, RULES["minSpan"] / min(size[:2]), RULES["minHeight"] / size[2])
        if any(abs(ratio - scale) > 0.005 for ratio in ratios):
            for field, value in zip(("width", "depth", "height"), size):
                setattr(item, field, round(value * scale, 6))
            notes.append(
                diagnostic("asset_ratio", label=item.name or asset.get('name', item.kind))
            )
    result.notes = unique_messages([*notes, *result.notes])[:20]
    return result


def mounted_on_wall(item, layout):
    """背面全宽与高度范围都有实墙，不能把电器挂在窗或门上。"""
    # 玻璃隔断与玻璃栏板不是可靠的壁挂安装面；矮墙只保留实体基座部分。
    layout = layout.model_copy(update={"walls": [
        w.model_copy(update={"height": w.sill_height})
        if w.boundary_type in {"glazing", "glass_railing"} else w
        for w in layout.walls
        if w.boundary_type not in {"glazing", "glass_railing"} or w.sill_height > 0
    ]})
    angle = math.radians(item.rotation)
    c, s = math.cos(angle), math.sin(angle)
    # walls_at_height 返回此高度范围的实体并集；再逐层验证，防止窗楣替代整片安装面。
    low, high = item.elevation, item.elevation + item.height
    cuts = sorted(
        {
            low,
            high,
            *[
                v
                for opening in layout.openings
                for v in (opening.bottom, opening.bottom + opening.height)
                if low < v < high
            ],
            *[w.height for w in layout.walls if low < w.height < high],
        }
    )
    back = LineString(
        [
            (item.x + dx * c + item.depth / 2 * s, item.y + dx * s - item.depth / 2 * c)
            for dx in (-item.width * 0.45, item.width * 0.45)
        ]
    )
    for bottom, top in itertools.pairwise(cuts):
        level = (bottom + top) / 2
        support = walls_at_height(layout, level, level + 0.0001)
        if not support.buffer(0.15).covers(back):
            return False
    return True


def supports_device(other, item, surface, shape, *, assets=None):
    rules = RULES["countertop"]
    template = furniture_template(other, assets)
    if (
        other.room_id != item.room_id
        or other.edit_hidden
        or other.kind not in rules["kinds"]
        or template in rules["excludedTemplates"]
        or not rules["height"][0] <= other.elevation + other.height <= rules["height"][1]
    ):
        return False
    if not surface.buffer(rules["edgeTolerance"]).covers(shape):
        return False
    if template in {"cornerDesk", "roundTable", "ovalTable"}:
        # 按桌面局部轮廓检查，避免设备落在转角缺口或圆桌外接矩形的空角。
        local = rotate(translate(shape, -other.x, -other.y), -other.rotation, origin=(0, 0))
        if template in {"roundTable", "ovalTable"}:
            return all(
                math.hypot(x / other.width, y / other.depth) <= 0.5
                for x, y in local.exterior.coords
            )
        x, y = rules["cornerCutout"]
        cutout = box(x * other.width, y * other.depth, other.width / 2, other.depth / 2)
        return local.intersection(cutout).area <= 1e-6
    return True


class CoreNeed(NamedTuple):
    kind: FurnitureKind
    code: str
    alternatives: tuple[FurnitureKind, ...] = ()
    requires: FurnitureKind | None = None


# 同一用途的替代品和配套关系只在这里定义，展示文案不参与判定。
_NEED_LABELS = json.loads(
    (Path(__file__).resolve().parents[2] / "shared" / "furniture-needs.json").read_text(encoding="utf-8")
)
_SEATS = ("bench", "armchair")
CORE_NEEDS: dict[RoomKind, tuple[CoreNeed, ...]] = {
    "bedroom": (CoreNeed("bed", "bed"),),
    "living": (CoreNeed("sofa", "seating", ("armchair",)),),
    "kitchen": (CoreNeed("counter", "counter"),),
    "bathroom": (CoreNeed("toilet", "toilet"), CoreNeed("sink", "sink")),
    "dining": (
        CoreNeed("table", "dining_table"),
        CoreNeed("chair", "dining_chair", _SEATS, requires="table"),
    ),
    "study": (
        CoreNeed("desk", "desk", ("table",)),
        CoreNeed("chair", "desk_chair", _SEATS, requires="desk"),
    ),
}


def room_use(room, room_intents):
    intent = room_intents.get(room.id)
    return intent.intended_use if intent else room.kind


def planning_requirements(options):
    return " ".join((options.get("notes", ""), options.get("style_description", ""))).strip()


def allow_local_changes(intent, requirements):
    """只在未指定布局或仅有风格偏好时允许本地调整。"""
    return intent.style_only if intent else not requirements.strip()


def functional_gaps(layout, plan, room_intents=None):
    """按实际用途和明确排除项检查房间核心功能。"""
    room_intents = room_intents or {}
    placed = defaultdict(set)
    for item in plan.items:
        if not item.edit_hidden:
            placed[item.room_id].add(item.kind)
    gaps = []
    for room in layout.rooms:
        use = room_use(room, room_intents)
        if (
            use not in CORE_NEEDS or room.edit_hidden or room.edit_locked
            or Polygon([(p.x, p.y) for p in room.polygon]).area < 2
        ):
            continue
        intent = room_intents.get(room.id)
        excluded = intent.excluded_furniture if intent else ()
        for need in CORE_NEEDS[use]:
            if need.kind in excluded or need.requires in excluded:
                continue
            kinds = {need.kind, *need.alternatives}.difference(excluded)
            if not kinds or placed[room.id].intersection(kinds):
                continue
            label = _NEED_LABELS[need.code][diagnostic_language.get()]
            gaps.append(
                {
                    "room_id": room.id,
                    "room_name": room.name,
                    "need_code": need.code,
                    "need": label,
                    "kinds": sorted(kinds),
                    "message": diagnostic("room_need_missing", room=room.name, label=label),
                }
            )
    return gaps
