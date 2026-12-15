"""生成专用的实物比例、安装依附与功能检查；不作用于人工编辑。"""

import itertools
import math
import re
from statistics import median

from shapely.affinity import rotate, translate
from shapely.geometry import LineString, Polygon, box

from .placement_geometry import walls_at_height
from .white_furniture import TEMPLATE_BY_ASSET, WHITE_FURNITURE


def normalize_catalog_sizes(plan, assets):
    result = plan.model_copy(deep=True)
    notes = []
    for item in result.items:
        asset = assets.get(item.asset_id, {})
        size = asset.get("dimensions")
        surface = asset.get("placement_surface")
        if item.white_template:
            asset = WHITE_FURNITURE[item.white_template]
            surface = asset.get("placement_surface", "floor")
            if not item.name:
                item.name = asset["label"]
            # 通用家具按户型伸缩。设备保留比例，圆桌按短边收圆，避免侵占过道。
            if item.white_template in {"roundTable", "roundCoffee"}:
                item.width = item.depth = min(item.width, item.depth)
            if item.kind == "model":
                size = asset["size"]
        item.placement_surface = surface
        if surface == "wall" and item.elevation < 0.3:
            item.elevation = asset.get("default_elevation", 1.5)
            notes.append(f"{item.name or item.kind}已调整到壁挂安装高度")
        elif (
            surface == "floor"
            and item.elevation > 0.05
            and item.kind not in {"wall_television"}
        ):
            item.elevation = 0
            notes.append(f"{item.name or item.kind}已落地")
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
        scale = min(scale, 6 / size[0], 6 / size[1], 3 / size[2])
        scale = max(scale, .1 / size[0], .1 / size[1], .02 / size[2])
        if any(abs(ratio - scale) > 0.005 for ratio in ratios):
            for field, value in zip(("width", "depth", "height"), size):
                setattr(item, field, round(value * scale, 6))
            notes.append(
                f"{item.name or asset.get('name', item.kind)}已按素材比例校正尺寸"
            )
    result.notes = list(dict.fromkeys([*notes, *result.notes]))[:20]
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


def supports_device(other, item, surface, shape):
    template = other.white_template
    if other.panorama_asset and other.panorama_asset.snapshot == other.asset_id:
        template = TEMPLATE_BY_ASSET.get(other.panorama_asset.catalog_kind, template)
    if (
        other.room_id != item.room_id
        or other.edit_hidden
        or other.kind not in {"desk", "table", "counter", "tv_console", "cabinet"}
        or template in {"sinkCounter", "hobCounter", "vanity"}
        or not 0.45 <= other.elevation + other.height <= 1.25
    ):
        return False
    if not surface.buffer(0.015).covers(shape):
        return False
    if template in {"cornerDesk", "roundTable", "ovalTable"}:
        # 按桌面局部轮廓检查，避免设备落在转角缺口或圆桌外接矩形的空角。
        local = rotate(translate(shape, -other.x, -other.y), -other.rotation, origin=(0, 0))
        if template in {"roundTable", "ovalTable"}:
            return all(
                math.hypot(x / other.width, y / other.depth) <= 0.5
                for x, y in local.exterior.coords
            )
        cutout = box(-0.11 * other.width, 0.03 * other.depth, other.width / 2, other.depth / 2)
        return local.intersection(cutout).area <= 1e-6
    return True


def functional_gaps(layout, plan, requirements=""):
    """只检查明确房间的核心用途；小房间不强塞配件。"""
    rules = {
        "bedroom": [({"bed"}, "床")],
        "living": [({"sofa", "armchair"}, "座椅")],
        "kitchen": [({"counter"}, "厨房操作台")],
        "bathroom": [({"toilet"}, "坐便器"), ({"sink"}, "洗手台")],
        "dining": [({"table"}, "餐桌"), ({"chair", "bench", "armchair"}, "餐椅")],
        "study": [({"desk", "table"}, "书桌"), ({"chair", "bench", "armchair"}, "书椅")],
    }
    aliases = {
        "坐便器": "坐便器|马桶", "洗手台": "洗手台|洗漱台|洗脸盆", "厨房操作台": "厨房操作台|操作台",
        "餐椅": "餐椅|椅子?|座椅|凳子?", "书椅": "书椅|办公椅|电脑椅|椅子?|座椅|凳子?",
        "餐桌": "餐桌|餐桌椅|桌椅", "书桌": "书桌|办公桌|书桌椅|桌椅",
    }
    clauses = [part.strip() for part in re.split(r"[，,。；;\n]", requirements)]
    gaps = []
    for room in layout.rooms:
        if (
            room.kind not in rules or room.edit_hidden or room.edit_locked
            or Polygon([(p.x, p.y) for p in room.polygon]).area < 2
        ):
            continue
        # 桑拿房和独立淋浴间有时归在 bathroom，大类本身不足以推断有马桶或洗手池。
        if room.kind == "bathroom" and re.fullmatch(
            r"(?:桑拿[间房室]|蒸汽[间房室]|淋浴[间房室]|洗浴间|sauna|shower room)(?:\s*[（(][^()（）]*[)）])?",
            room.name.strip(), re.IGNORECASE,
        ):
            continue
        scope = rf"(?:(?:我|全屋|所有房间)\s*|{re.escape(room.name)}(?:里|内)?\s*)?"
        for kinds, label in rules[room.kind]:
            # 仅识别清晰的否定要求，不从含糊描述推断用户意图。
            exclude = rf"{scope}(?:不需要|不放|不要|不设|无需)\s*(?:{aliases.get(label, label)})[了的吧]?[！!。\s]*"
            if any(re.fullmatch(exclude, clause) for clause in clauses):
                if label in {"餐桌", "书桌"}:
                    break
                continue
            if label == "书椅" and any(re.fullmatch(rf"{scope}(?:只用|只要)?站立办公", clause) for clause in clauses):
                continue
            if any(item.room_id == room.id and item.kind in kinds and not item.edit_hidden for item in plan.items):
                continue
            gaps.append(
                {
                    "room_id": room.id,
                    "need": label,
                    "kinds": sorted(kinds),
                    "message": f"{room.name}尚缺{label}，需要检查可用空间",
                }
            )
    return gaps
