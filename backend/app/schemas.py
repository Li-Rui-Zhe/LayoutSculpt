"""户型识别 → 空间设计 → GLB 建模的数据契约，所有长度以米计。"""

import math
from itertools import pairwise
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, model_validator
from shapely.geometry import LineString, Polygon

from .diy_schema import DiyDesign
from .spatial.surface_catalog import (
    CUSTOM_COLOR_PATTERN,
    FLOOR_MATERIALS,
    WALL_MATERIALS,
    TextureReference,
)
from .white_furniture import WHITE_FURNITURE

Number = Annotated[float, Field(ge=-60, le=60, allow_inf_nan=False)]
Positive = Annotated[float, Field(gt=0, le=60, allow_inf_nan=False)]


class StrictModel(BaseModel):
    model_config = ConfigDict(extra="forbid", allow_inf_nan=False)


class Point(StrictModel):
    x: Number
    y: Number


class EditableObject(StrictModel):
    edit_id: str | None = Field(default=None, max_length=100)
    edit_locked: bool = False
    edit_hidden: bool = False
    edit_group: str | None = Field(default=None, max_length=40)


class Room(EditableObject):
    id: str = Field(min_length=1, max_length=40)
    name: str = Field(min_length=1, max_length=60)
    kind: Literal[
        "living",
        "dining",
        "bedroom",
        "kitchen",
        "bathroom",
        "balcony",
        "hall",
        "study",
        "other",
    ]
    polygon: list[Point] = Field(min_length=3, max_length=24)
    balcony_type: Literal["unknown", "open", "enclosed"] = "unknown"
    floor_finish: Literal["default", "oak", "walnut", "tile", "stone"] = "default"
    floor_enabled: bool = True
    floor_rotation: float = Field(default=0, ge=-180, le=180)
    floor_scale: float = Field(default=1, ge=0.1, le=10)
    floor_pattern: Literal["texture", "tiles"] = "texture"
    floor_tile_width: float = Field(default=0.6, ge=0.05, le=3)
    floor_tile_depth: float = Field(default=0.6, ge=0.05, le=3)
    floor_grout: float = Field(default=0.003, ge=0, le=0.02)
    floor_grout_color: Literal["#b9b5ad", "#e5e1d9", "#6f706c", "#cbb99d"] = "#b9b5ad"
    floor_material: (
        Literal[FLOOR_MATERIALS]
        | TextureReference
        | Annotated[
            str, Field(pattern=CUSTOM_COLOR_PATTERN, min_length=13, max_length=13)
        ]
        | None
    ) = None


class WallFinishRegion(StrictModel):
    side: Literal["left", "right"]
    offset: float = Field(ge=0, le=60)
    width: float = Field(ge=0.05, le=60)
    bottom: float = Field(ge=0, le=4.5)
    height: float = Field(ge=0.05, le=4.5)
    material: Literal[WALL_MATERIALS] | TextureReference


class Wall(EditableObject):
    id: str = Field(min_length=1, max_length=40)
    start: Point
    end: Point
    thickness: float = Field(ge=0.06, le=0.6)
    height: float = Field(ge=0.3, le=4.5, description="墙体实际高度，支持阳台栏板和矮隔墙；非防护规范校验")
    exterior: bool
    cutaway_keep: bool = Field(default=False, description="仅控制展示：剖切时保留此背景墙，不改变实际结构")
    boundary_type: Literal["wall", "parapet", "glass_railing", "glazing"] = "wall"
    sill_height: float = Field(default=0, ge=0, le=4.5, description="玻璃围护下方实体基座高度，米；不改变总高度")
    load_bearing: bool = False
    finish: Literal["default", "white", "cream", "sage", "gray"] = "default"
    wall_material: Literal[WALL_MATERIALS] | TextureReference | None = None
    material_left: Literal[WALL_MATERIALS] | TextureReference | None = None
    material_right: Literal[WALL_MATERIALS] | TextureReference | None = None
    finish_regions: list[WallFinishRegion] = Field(default_factory=list, max_length=8)

    @model_validator(mode="after")
    def valid_regions(self):
        if self.boundary_type in {"glass_railing", "glazing"}:
            if self.load_bearing:
                raise ValueError("承重实墙不能直接转换为玻璃围护")
            if self.sill_height >= self.height:
                raise ValueError("玻璃围护基座必须低于围护总高度")
        length = math.hypot(self.end.x - self.start.x, self.end.y - self.start.y)
        for i, r in enumerate(self.finish_regions):
            if (
                r.offset + r.width > length + 1e-6
                or r.bottom + r.height > self.height + 1e-6
            ):
                raise ValueError("局部饰面超出墙体边界")
            for other in self.finish_regions[:i]:
                if (
                    r.side == other.side
                    and min(r.offset + r.width, other.offset + other.width)
                    > max(r.offset, other.offset) + 1e-6
                    and min(r.bottom + r.height, other.bottom + other.height)
                    > max(r.bottom, other.bottom) + 1e-6
                ):
                    raise ValueError("同一墙面局部饰面不能重叠")
        return self


class Opening(EditableObject):
    wall_id: str = Field(min_length=1, max_length=40)
    kind: Literal["door", "window", "passage"]
    offset: float = Field(ge=0, le=60)
    width: Positive
    height: float = Field(gt=0, le=4.5)
    bottom: float = Field(ge=0, le=3)
    door_leaf: bool = True
    hinge: Literal["start", "end"] = "start"
    swing: Literal["left", "right"] = "left"
    angle: float = Field(default=90.0, ge=0, le=110)
    door_style: Literal["hinged", "double", "sliding"] = "hinged"
    door_material: Literal["wood", "glass"] = "wood"
    window_style: Literal["fixed", "casement", "sliding"] = "fixed"
    glass_type: Literal["clear", "frosted"] = "clear"


class LightFixture(EditableObject):
    id: str = Field(min_length=1, max_length=40)
    name: str = Field(min_length=1, max_length=60)
    kind: Literal["bulb", "pendant", "floor_lamp", "ceiling", "downlight", "table_lamp"]
    x: Number
    y: Number
    elevation: float = Field(default=2.4, ge=0.3, le=4.5)
    lumens: float = Field(default=800, ge=0, le=3000)
    temperature: Literal[2700, 3000, 4000, 6500] = 3000
    enabled: bool = True


def signed_area(polygon: list[Point]) -> float:
    return (
        sum(a.x * b.y - b.x * a.y for a, b in zip(polygon, polygon[1:] + polygon[:1]))
        / 2
    )


def validate_polygon(polygon: list[Point], label: str):
    if not Polygon([(p.x, p.y) for p in polygon]).is_valid:
        raise ValueError(f"{label} 多边形不能自交、自接触或折返")
    if len({(p.x, p.y) for p in polygon}) != len(polygon):
        raise ValueError(f"{label} 多边形包含重复顶点")

    def cross(a, b, c):
        return (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x)

    edges = list(zip(polygon, polygon[1:] + polygon[:1]))
    for i, (a, b) in enumerate(edges):
        for j, (c, d) in enumerate(edges):
            if j <= i + 1 or (i == 0 and j == len(edges) - 1):
                continue
            if (
                max(min(a.x, b.x), min(c.x, d.x))
                > min(max(a.x, b.x), max(c.x, d.x)) + 1e-7
            ):
                continue
            if (
                max(min(a.y, b.y), min(c.y, d.y))
                > min(max(a.y, b.y), max(c.y, d.y)) + 1e-7
            ):
                continue
            if (
                cross(a, b, c) * cross(a, b, d) <= 0
                and cross(c, d, a) * cross(c, d, b) <= 0
            ):
                raise ValueError(f"{label} 多边形不能自交或自接触")


def contains(point: Point, polygon: list[Point]) -> bool:
    """包含边界的奇偶规则，用于房间及家具归属检查。"""
    inside = False
    for a, b in zip(polygon, polygon[1:] + polygon[:1]):
        cross = (point.x - a.x) * (b.y - a.y) - (point.y - a.y) * (b.x - a.x)
        if (
            abs(cross) < 1e-5
            and min(a.x, b.x) - 1e-5 <= point.x <= max(a.x, b.x) + 1e-5
            and min(a.y, b.y) - 1e-5 <= point.y <= max(a.y, b.y) + 1e-5
        ):
            return True
        if (a.y > point.y) != (b.y > point.y) and point.x < (b.x - a.x) * (
            point.y - a.y
        ) / (b.y - a.y) + a.x:
            inside = not inside
    return inside


class PresentationLayer(StrictModel):
    """Independent authored decoration, kept separate from structural evidence."""
    id: str = Field(min_length=1, max_length=80)
    name: str = Field(min_length=1, max_length=80)
    asset_id: str = Field(pattern=r"^snapshot:[a-f0-9]{64}$")
    parent_furniture_id: str | None = Field(default=None, min_length=1, max_length=100)
    parent_wall_id: str | None = Field(default=None, min_length=1, max_length=40)
    x: Number
    y: Number
    elevation: Number
    rotation: float = Field(default=0, ge=-360, le=360)
    visible: bool = True
    cutaway_upper: bool = False
    cutaway_only: bool = False


class DimensionAnchor(StrictModel):
    wall_id: str = Field(min_length=1, max_length=40)
    meters: Positive
    source: Literal["measured", "drawing"]


class DimensionBasis(StrictModel):
    source: Literal["unknown", "estimated", "image_dimensions", "user_reference"] = "unknown"
    anchors: list[DimensionAnchor] = Field(default_factory=list, max_length=2)
    inconsistent: bool = False

    @model_validator(mode="after")
    def check_anchors(self):
        if (self.source == "user_reference") != bool(self.anchors):
            raise ValueError("用户校准需要参考墙记录；自动估算不能携带人工校准记录")
        if len({a.wall_id for a in self.anchors}) != len(self.anchors):
            raise ValueError("复核参考墙不能重复")
        return self


class FurnitureSizeReference(StrictModel):
    source: Literal["product", "measured"]
    width: float = Field(ge=0.1, le=6)
    depth: float = Field(ge=0.1, le=6)
    height: float = Field(ge=0.02, le=3)


class Layout(StrictModel):
    title: str = Field(min_length=1, max_length=80)
    confidence: float = Field(ge=0, le=1)
    scale_note: str = Field(max_length=800)
    dimension_basis: DimensionBasis | None = None
    warnings: list[str] = Field(max_length=30)
    # Automatic wall/floor union retains concave corners and wall thickness.
    outline: list[Point] = Field(min_length=3, max_length=512)
    rooms: list[Room] = Field(max_length=35)
    walls: list[Wall] = Field(max_length=120)
    openings: list[Opening] = Field(max_length=80)
    lights: list[LightFixture] = Field(default_factory=list, max_length=12)
    presentation_layers: list[PresentationLayer] = Field(default_factory=list, max_length=64)

    @model_validator(mode="after")
    def check_geometry(self):
        if len({layer.id for layer in self.presentation_layers}) != len(self.presentation_layers):
            raise ValueError("展示陈设层 ID 必须唯一")
        validate_polygon(self.outline, "外轮廓")
        if abs(signed_area(self.outline)) < 2:
            raise ValueError("户型外轮廓面积必须大于 2 平方米")
        for values, label in [(self.rooms, "房间"), (self.walls, "墙体")]:
            if len({v.id for v in values}) != len(values):
                raise ValueError(f"{label} ID 必须唯一")
        for room in self.rooms:
            validate_polygon(room.polygon, room.id)
            if abs(signed_area(room.polygon)) < 0.2:
                raise ValueError(f"{room.id} 房间多边形面积过小")
            if (
                not Polygon([(p.x, p.y) for p in self.outline])
                .buffer(1e-6)
                .covers(Polygon([(p.x, p.y) for p in room.polygon]))
            ):
                raise ValueError(f"{room.id} 房间超出外轮廓")
        walls = {w.id: w for w in self.walls}
        for layer in self.presentation_layers:
            if layer.parent_wall_id and layer.parent_wall_id not in walls:
                raise ValueError("陈设关联的墙体已不存在，请解除墙体联动后保存")
            if layer.parent_wall_id and layer.parent_furniture_id:
                raise ValueError("同一陈设只能选择墙体或家具中的一种联动方式")
        for wall in self.walls:
            if math.hypot(wall.end.x - wall.start.x, wall.end.y - wall.start.y) < 0.05:
                raise ValueError(f"{wall.id} 墙体长度不足")
        for opening in self.openings:
            if opening.wall_id not in walls:
                raise ValueError(f"门窗引用不存在的墙体 {opening.wall_id}")
            w = walls[opening.wall_id]
            if w.boundary_type == "glass_railing":
                raise ValueError("玻璃栏板不能安装门窗，请先拆分墙段")
            if (
                opening.offset + opening.width
                > math.hypot(w.end.x - w.start.x, w.end.y - w.start.y) + 1e-6
            ):
                raise ValueError(f"{w.id} 门窗超出墙体")
            if opening.bottom + opening.height > w.height + 1e-6:
                raise ValueError(f"{w.id} 门窗超出墙体高度")
        for wall_id in walls:
            openings = sorted(
                [o for o in self.openings if o.wall_id == wall_id],
                key=lambda o: o.offset,
            )
            for first, second in pairwise(openings):
                if first.offset + first.width > second.offset + 1e-6:
                    raise ValueError(f"{wall_id} 门窗开口相互重叠")
        outline = Polygon([(p.x, p.y) for p in self.outline]).buffer(1e-6)
        room_shapes = []
        for room in self.rooms:
            shape = Polygon([(p.x, p.y) for p in room.polygon])
            if any(shape.intersection(other).area > 1e-6 for other in room_shapes):
                raise ValueError(f"{room.name} 与其他房间地面重叠，请修正净空边界")
            room_shapes.append(shape)
        wall_lines = []
        for wall in self.walls:
            line = LineString([(wall.start.x, wall.start.y), (wall.end.x, wall.end.y)])
            if not outline.covers(line):
                raise ValueError(f"墙体 {wall.id} 中心线超出户型轮廓")
            if any(line.intersection(other).length > 1e-6 for other in wall_lines):
                raise ValueError(f"墙体 {wall.id} 与其他墙体存在重复线段")
            wall_lines.append(line)
        if any(o.bottom != 0 for o in self.openings if o.kind in {"door", "passage"}):
            raise ValueError("门和通道必须从地面开始")
        if len({light.id for light in self.lights}) != len(self.lights):
            raise ValueError("灯具 ID 必须唯一")
        for light in self.lights:
            if not contains(Point(x=light.x, y=light.y), self.outline):
                raise ValueError(f"灯具 {light.name} 超出户型轮廓")
        return self


class PanoramaAsset(StrictModel):
    snapshot: str = Field(pattern=r"^snapshot:[a-f0-9]{64}$")
    catalog_kind: str = Field(pattern=r"^[a-z0-9_]{1,64}$")


class Furniture(EditableObject):
    white_template: str | None = Field(default=None, max_length=60)
    panorama_asset: PanoramaAsset | None = None
    placement_surface: Literal["floor", "wall", "countertop"] | None = None
    size_reference: FurnitureSizeReference | None = None
    parent_furniture_id: str | None = Field(default=None, min_length=1, max_length=100)
    name: str = Field(default="", max_length=60)
    room_id: str = Field(min_length=1, max_length=40)
    kind: Literal[
        "sofa",
        "bed",
        "table",
        "chair",
        "cabinet",
        "counter",
        "bathtub",
        "toilet",
        "sink",
        "plant",
        "rug",
        "desk",
        "shower",
        "shower_walk_in",
        "shower_open",
        "refrigerator",
        "television",
        "wall_television",
        "tv_console",
        "coffee_table",
        "side_table",
        "nightstand",
        "bookshelf",
        "shoe_cabinet",
        "washing_machine",
        "dishwasher",
        "oven",
        "armchair",
        "bench",
        "custom",
        "model",
    ]
    x: Number
    y: Number
    width: float = Field(ge=0.1, le=6)
    depth: float = Field(ge=0.1, le=6)
    height: float = Field(ge=0.02, le=3)
    elevation: float = Field(default=0, ge=0, le=3)
    rotation: float = Field(ge=-360, le=360)
    diy: DiyDesign | None = None
    source_asset_id: str | None = Field(
        default=None, pattern=r"^(file:[a-f0-9]{24}|diy:[a-f0-9]{32})$"
    )
    asset_family: str | None = Field(default=None, max_length=60)
    asset_id: str | None = Field(
        default=None,
        pattern=r"^(file:[a-f0-9]{24}|diy:[a-f0-9]{32}|snapshot:[a-f0-9]{64})$",
    )

    @model_validator(mode="before")
    @classmethod
    def default_mount_height(cls, data):
        if (
            isinstance(data, dict)
            and data.get("kind") == "wall_television"
            and "elevation" not in data
        ):
            return {**data, "elevation": 1.05}
        return data

    @model_validator(mode="after")
    def custom_design_required(self):
        if self.elevation + self.height > 4.5:
            raise ValueError("家具顶部高度不能超过 4.5 米")
        if self.white_template:
            entry = WHITE_FURNITURE.get(self.white_template)
            if not entry or entry["kind"] != self.kind or self.asset_id or self.source_asset_id:
                # 手动换类、指定实物或旧客户端保存时，以实际家具为准。
                self.white_template = None
        if self.kind == "model" and not (self.asset_id or self.white_template):
            raise ValueError("模型家具必须选择具体素材或匹配的白模模板")
        if self.kind == "custom" and self.asset_id:
            raise ValueError("DIY 家具使用独立部件数据，不能同时引用 GLB")
        if (self.kind == "custom") != (self.diy is not None):
            raise ValueError("DIY 家具必须包含完整部件设计，普通家具不能携带 DIY 设计")
        return self


class Furnishing(StrictModel):
    items: list[Furniture] = Field(max_length=90)
    notes: list[str] = Field(max_length=20)

    @model_validator(mode="after")
    def limit_custom_parts(self):
        if sum(len(i.diy.parts) for i in self.items if i.diy) > 512:
            raise ValueError("单个户型最多容纳 512 个 DIY 部件，请简化素材或减少数量")
        return self


class CustomStyleFurnishing(Furnishing):
    render_style: Literal["natural", "cream", "modern"]
    wall_material: Literal[WALL_MATERIALS] | TextureReference
    floor_material: Literal[FLOOR_MATERIALS] | TextureReference


class JobOptions(StrictModel):
    creation_mode: Literal["model", "roam"] | None = None
    style: Literal["natural", "cream", "modern", "custom"] = "natural"
    style_description: str = Field(default="", max_length=1000)
    render_style: Literal["natural", "cream", "modern"] | None = None
    notes: str = Field(default="", max_length=3000)
    collaboration: bool = True
    review_mode: Literal["manual", "preview"] = "manual"
    recognition_mode: Literal["fast", "precise"] = "fast"
    model: str | None = Field(default=None, min_length=1, max_length=160)
    reasoning_effort: str | None = Field(default=None, min_length=1, max_length=40)
    furniture_mode: Literal["library", "basic"] = "library"
    wall_material: Literal[WALL_MATERIALS] | TextureReference | None = None
    floor_material: Literal[FLOOR_MATERIALS] | TextureReference | None = None

    @model_validator(mode="after")
    def custom_style_requires_description(self):
        self.style_description = self.style_description.strip()
        if self.style == "custom" and not self.style_description:
            raise ValueError("请填写自定义空间风格")
        if self.style != "custom":
            self.style_description = ""
        return self


class ContinueRequest(StrictModel):
    revision: str = Field(min_length=1, max_length=80)


class RetryRequest(StrictModel):
    reidentify: bool = False
    recognition_mode: Literal["fast", "precise"] = "fast"
    model: str | None = Field(default=None, min_length=1, max_length=160)
    reasoning_effort: str | None = Field(default=None, min_length=1, max_length=40)
    reuse_structure: bool = False

    @model_validator(mode="after")
    def recovery_keeps_original_model(self):
        if self.reuse_structure and self.reidentify:
            raise ValueError("重新识别与复用原结构不能同时选择")
        if self.reuse_structure and (
            {"model", "reasoning_effort", "recognition_mode"} & self.model_fields_set
        ):
            raise ValueError("恢复识别结构无需更换模型；如需重新识别，请使用普通重试")
        return self


class ManualEditRequest(StrictModel):
    name: str = Field(min_length=1, max_length=120)
    layout: Layout
    furniture: Furnishing

    @model_validator(mode="after")
    def check_edit(self):
        validate_furnishing(self.furniture, self.layout)
        furniture_ids = [f.edit_id for f in self.furniture.items if f.edit_id]
        if len(furniture_ids) != len(set(furniture_ids)):
            raise ValueError("家具编辑 ID 不能重复")
        furniture_by_id = {f.edit_id: f for f in self.furniture.items if f.edit_id}
        for item in [*self.furniture.items, *self.layout.presentation_layers]:
            parent = item.parent_furniture_id
            seen = {item.edit_id} if isinstance(item, Furniture) and item.edit_id else set()
            while parent:
                if parent in seen:
                    raise ValueError("家具联动关系不能形成循环")
                if parent not in furniture_by_id:
                    raise ValueError("联动家具不存在，请解除关系后重新选择")
                seen.add(parent)
                parent = furniture_by_id[parent].parent_furniture_id
        if not self.name.strip():
            raise ValueError("版本名称不能为空")
        outline = Polygon([(p.x, p.y) for p in self.layout.outline]).buffer(1e-6)
        for i, room in enumerate(self.layout.rooms):
            if not room.name.strip():
                raise ValueError("空间名称不能为空")
            shape = Polygon([(p.x, p.y) for p in room.polygon])
            for other in self.layout.rooms[:i]:
                if (
                    shape.intersection(
                        Polygon([(p.x, p.y) for p in other.polygon])
                    ).area
                    > 1e-6
                ):
                    raise ValueError(
                        f"空间「{room.name}」与「{other.name}」重叠，请调整边界或拆分空间"
                    )
        for i, wall in enumerate(self.layout.walls):
            line = LineString([(wall.start.x, wall.start.y), (wall.end.x, wall.end.y)])
            if not outline.covers(line):
                raise ValueError(f"墙体 {wall.id} 中心线超出户型轮廓")
            for other in self.layout.walls[:i]:
                previous = LineString(
                    [(other.start.x, other.start.y), (other.end.x, other.end.y)]
                )
                if line.intersection(previous).length > 1e-6:
                    raise ValueError(f"墙体 {wall.id} 与 {other.id} 存在重叠线段")
        for opening in self.layout.openings:
            if opening.kind in {"door", "passage"} and opening.bottom != 0:
                raise ValueError("门和通道必须从地面开始，离地高度应为 0")
        if len({light.id for light in self.layout.lights}) != len(self.layout.lights):
            raise ValueError("灯具 ID 必须唯一")
        for light in self.layout.lights:
            if not light.name.strip() or not contains(
                Point(x=light.x, y=light.y), self.layout.outline
            ):
                raise ValueError(f"灯具「{light.name}」名称为空或位置超出户型轮廓")
        return self


class StructureConfirmation(StrictModel):
    layout: Layout
    reviewed: Literal[True]
    revision: str = Field(min_length=64, max_length=64)


def validate_furnishing(plan: Furnishing, layout: Layout) -> Furnishing:
    from shapely.ops import unary_union

    from .placement_geometry import walls_at_height

    rooms = {room.id: room for room in layout.rooms}
    available = unary_union(
        [
            Polygon([(p.x, p.y) for p in r.polygon])
            for r in layout.rooms
            if not r.edit_hidden
        ]
    ).buffer(1e-6)
    for item in plan.items:
        room = rooms.get(item.room_id)
        if not room:
            raise ValueError(f"家具引用不存在的房间 {item.room_id}")
        if item.edit_hidden:
            continue
        if room.edit_hidden:
            raise ValueError(f"{item.kind} 家具所属空间已隐藏，请切换所属空间")
        angle = math.radians(item.rotation)
        corners = [
            (
                item.x + dx * math.cos(angle) - dy * math.sin(angle),
                item.y + dx * math.sin(angle) + dy * math.cos(angle),
            )
            for dx, dy in [
                (-item.width / 2, -item.depth / 2),
                (item.width / 2, -item.depth / 2),
                (item.width / 2, item.depth / 2),
                (-item.width / 2, item.depth / 2),
            ]
        ]
        shape = Polygon(corners)
        own = Polygon([(p.x, p.y) for p in room.polygon]).buffer(1e-6)
        if own.covers(shape):
            continue
        if not contains(
            Point(x=item.x, y=item.y), room.polygon
        ) or not available.covers(shape):
            if all(contains(Point(x=x, y=y), room.polygon) for x, y in corners):
                raise ValueError(f"{item.kind} 家具跨越凹形空间缺口，请缩小或移动")
            raise ValueError(
                f"{item.kind} 家具超出 {room.name} 或可用空间边界，请缩小或移动"
            )
        if (
            shape.intersection(
                walls_at_height(layout, item.elevation, item.elevation + item.height)
            ).area
            > 1e-6
        ):
            raise ValueError(f"{item.kind} 家具跨越房间实体墙，请缩小或移动")
    return plan
