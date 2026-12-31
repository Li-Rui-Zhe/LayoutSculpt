"""户型识别 → 空间设计 → GLB 建模的数据契约，所有长度以米计。"""

import math
from itertools import pairwise
from typing import Annotated, Literal, get_args

from pydantic import (
    BaseModel,
    ConfigDict,
    Field,
    StrictBool,
    ValidationInfo,
    model_validator,
)
from pydantic_core import PydanticCustomError
from shapely.geometry import LineString, Polygon

from .diy_schema import DiyDesign
from .project_ids import require_stable_ids
from .public_errors import diagnostic
from .review_diagnostics import StructureError
from .skills import OutputLanguage
from .spatial.rules import RULES
from .spatial.surface_catalog import (
    CUSTOM_COLOR_PATTERN,
    FLOOR_MATERIALS,
    WALL_MATERIALS,
    TextureReference,
)
from .white_furniture import FURNITURE_USES, TEMPLATE_BY_ASSET, WHITE_FURNITURE

Number = Annotated[float, Field(ge=-60, le=60, allow_inf_nan=False)]
Positive = Annotated[float, Field(gt=0, le=60, allow_inf_nan=False)]
RoomId = Annotated[str, Field(min_length=1, max_length=40)]
MAX_ROOMS = RULES["maxRooms"]
MAX_LIGHT_NAME_LENGTH = 60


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

    @classmethod
    def editor_fields(cls):
        return EditableObject.model_fields.keys()

    @model_validator(mode="before")
    @classmethod
    def exclude_editor_fields_from_ai(cls, data, info: ValidationInfo):
        if isinstance(data, dict) and info.context and info.context.get("ai_output"):
            excluded = cls.editor_fields()
            return {key: value for key, value in data.items() if key not in excluded}
        return data


RoomKind = Literal[
    "living",
    "dining",
    "bedroom",
    "kitchen",
    "bathroom",
    "shower_room",
    "sauna",
    "balcony",
    "hall",
    "study",
    "other",
]


class Room(EditableObject):
    id: RoomId
    name: str = Field(min_length=1, max_length=60)
    kind: RoomKind
    polygon: list[Point] = Field(min_length=3, max_length=RULES["maxRoomCorners"])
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
    height: float = Field(ge=0.3, le=4.5, description="Actual wall height, including balcony parapets and low partitions. Does not check safety-code compliance.")
    exterior: bool
    cutaway_keep: bool = Field(default=False, description="Keep this wall visible in cutaway views without changing the physical structure.")
    boundary_type: Literal["wall", "parapet", "glass_railing", "glazing"] = "wall"
    sill_height: float = Field(default=0, ge=0, le=4.5, description="Solid base height below the glazing in meters. The total height stays the same.")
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
                raise ValueError(diagnostic("load_bearing_glass"))
            if self.sill_height >= self.height:
                raise ValueError(diagnostic("glass_sill_height"))
        length = math.hypot(self.end.x - self.start.x, self.end.y - self.start.y)
        for i, r in enumerate(self.finish_regions):
            if (
                r.offset + r.width > length + 1e-6
                or r.bottom + r.height > self.height + 1e-6
            ):
                raise ValueError(diagnostic("finish_out_of_bounds"))
            for other in self.finish_regions[:i]:
                if (
                    r.side == other.side
                    and min(r.offset + r.width, other.offset + other.width)
                    > max(r.offset, other.offset) + 1e-6
                    and min(r.bottom + r.height, other.bottom + other.height)
                    > max(r.bottom, other.bottom) + 1e-6
                ):
                    raise ValueError(diagnostic("finish_overlap"))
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
    name: str = Field(min_length=1, max_length=MAX_LIGHT_NAME_LENGTH)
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
        raise StructureError("polygon_invalid", diagnostic("polygon_self_contact", label=label))
    if len({(p.x, p.y) for p in polygon}) != len(polygon):
        raise StructureError("polygon_invalid", diagnostic("polygon_duplicate_vertex", label=label))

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
                raise StructureError("polygon_invalid", diagnostic("polygon_self_intersection", label=label))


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
            raise ValueError(diagnostic("dimension_reference_required"))
        if len({a.wall_id for a in self.anchors}) != len(self.anchors):
            raise ValueError(diagnostic("dimension_reference_duplicate"))
        return self


FurnitureSpan = Annotated[float, Field(ge=RULES["minSpan"], le=RULES["maxSpan"])]
FurnitureHeight = Annotated[float, Field(ge=RULES["minHeight"], le=RULES["maxHeight"])]


class FurnitureSizeReference(StrictModel):
    source: Literal["product", "measured"]
    width: FurnitureSpan
    depth: FurnitureSpan
    height: FurnitureHeight


class Layout(StrictModel):
    title: str = Field(min_length=1, max_length=80)
    confidence: float = Field(ge=0, le=1)
    scale_note: str = Field(max_length=800)
    dimension_basis: DimensionBasis | None = None
    warnings: list[str] = Field(max_length=30)
    # Automatic wall/floor union retains concave corners and wall thickness.
    outline: list[Point] = Field(min_length=3, max_length=RULES["maxOutlinePoints"])
    rooms: list[Room] = Field(max_length=MAX_ROOMS)
    # 原图房间类型参与结构确认，设计用途单独随版本保存。
    room_uses: dict[RoomId, RoomKind] = Field(default_factory=dict, max_length=MAX_ROOMS)
    walls: list[Wall] = Field(max_length=RULES["maxWalls"])
    openings: list[Opening] = Field(max_length=RULES["maxOpenings"])
    lights: list[LightFixture] = Field(default_factory=list, max_length=RULES["maxLights"])
    presentation_layers: list[PresentationLayer] = Field(default_factory=list, max_length=64)

    @model_validator(mode="after")
    def check_geometry(self):
        if len({layer.id for layer in self.presentation_layers}) != len(self.presentation_layers):
            raise ValueError(diagnostic("presentation_duplicate_id"))
        validate_polygon(self.outline, diagnostic("outline_label"))
        if abs(signed_area(self.outline)) < 2:
            raise ValueError(diagnostic("outline_area"))
        for values, label in [(self.rooms, diagnostic("room_label")), (self.walls, diagnostic("wall_label"))]:
            if len({v.id for v in values}) != len(values):
                raise ValueError(diagnostic("duplicate_layout_id", label=label))
        if self.room_uses.keys() - {room.id for room in self.rooms}:
            raise ValueError(diagnostic("room_use_unknown"))
        for room in self.rooms:
            validate_polygon(room.polygon, room.id)
            if abs(signed_area(room.polygon)) < 0.2:
                raise StructureError(
                    "polygon_invalid", diagnostic("room_polygon_small", room=room.id),
                    summary=diagnostic("room_area_small", room=room.id),
                )
            if (
                not Polygon([(p.x, p.y) for p in self.outline])
                .buffer(1e-6)
                .covers(Polygon([(p.x, p.y) for p in room.polygon]))
            ):
                raise StructureError("room_outside", diagnostic("room_outside", room=room.id))
        walls = {w.id: w for w in self.walls}
        for layer in self.presentation_layers:
            if layer.parent_wall_id and layer.parent_wall_id not in walls:
                raise ValueError(diagnostic("display_wall_missing"))
            if layer.parent_wall_id and layer.parent_furniture_id:
                raise ValueError(diagnostic("display_link_conflict"))
        for wall in self.walls:
            if math.hypot(wall.end.x - wall.start.x, wall.end.y - wall.start.y) < 0.05:
                raise ValueError(diagnostic("wall_short", wall=wall.id))
        for opening in self.openings:
            if opening.wall_id not in walls:
                raise StructureError("opening_wall_missing", diagnostic("opening_wall_missing", wall=opening.wall_id))
            w = walls[opening.wall_id]
            if w.boundary_type == "glass_railing":
                raise StructureError("opening_on_glass_railing", diagnostic("opening_on_glass_railing"))
            if (
                opening.offset + opening.width
                > math.hypot(w.end.x - w.start.x, w.end.y - w.start.y) + 1e-6
            ):
                raise StructureError(
                    "opening_out_of_bounds", diagnostic("opening_out_of_bounds", wall=w.id), wall_id=w.id
                )
            if opening.bottom + opening.height > w.height + 1e-6:
                raise StructureError("opening_height", diagnostic("opening_height", wall=w.id), wall_id=w.id)
        for wall_id in walls:
            openings = sorted(
                [o for o in self.openings if o.wall_id == wall_id],
                key=lambda o: o.offset,
            )
            for first, second in pairwise(openings):
                if first.offset + first.width > second.offset + 1e-6:
                    raise StructureError(
                        "opening_overlap", diagnostic("opening_overlap", wall=wall_id), wall_id=wall_id
                    )
        outline = Polygon([(p.x, p.y) for p in self.outline]).buffer(1e-6)
        room_shapes = []
        for room in self.rooms:
            shape = Polygon([(p.x, p.y) for p in room.polygon])
            if any(shape.intersection(other).area > 1e-6 for other in room_shapes):
                raise StructureError("room_overlap", diagnostic("room_overlap", room=room.name))
            room_shapes.append(shape)
        wall_lines = []
        for wall in self.walls:
            line = LineString([(wall.start.x, wall.start.y), (wall.end.x, wall.end.y)])
            if not outline.covers(line):
                raise StructureError(
                    "wall_outside", diagnostic("wall_outside", wall=wall.id),
                    summary=diagnostic("wall_boundary_summary", wall=wall.id),
                )
            if any(line.intersection(other).length > 1e-6 for other in wall_lines):
                raise StructureError("wall_duplicate", diagnostic("wall_duplicate", wall=wall.id))
            wall_lines.append(line)
        if any(o.bottom != 0 for o in self.openings if o.kind in {"door", "passage"}):
            raise ValueError(diagnostic("passage_floor"))
        if len({light.id for light in self.lights}) != len(self.lights):
            raise ValueError(diagnostic("duplicate_light_id"))
        for light in self.lights:
            if not contains(Point(x=light.x, y=light.y), self.outline):
                raise ValueError(diagnostic("light_outside", light=light.name))
        return self


class PanoramaAsset(StrictModel):
    snapshot: str = Field(pattern=r"^snapshot:[a-f0-9]{64}$")
    catalog_kind: str = Field(pattern=r"^[a-z0-9_]{1,64}$")


FurnitureKind = Literal[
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


class Furniture(EditableObject):
    auto_name: bool = False
    use_id: Literal[tuple(FURNITURE_USES)] | None = None
    white_template: Literal[tuple(WHITE_FURNITURE)] | None = None
    panorama_asset: PanoramaAsset | None = None
    placement_surface: Literal["floor", "wall", "countertop"] | None = None
    size_reference: FurnitureSizeReference | None = None
    parent_furniture_id: str | None = Field(default=None, min_length=1, max_length=100)
    name: str = Field(default="", max_length=60)
    room_id: RoomId
    kind: FurnitureKind
    x: Number
    y: Number
    width: FurnitureSpan
    depth: FurnitureSpan
    height: FurnitureHeight
    elevation: float = Field(default=0, ge=0, le=RULES["maxElevation"])
    rotation: float = Field(ge=-360, le=360)
    diy: DiyDesign | None = None
    source_asset_id: str | None = Field(
        default=None, pattern=r"^(file:[a-f0-9]{24}|diy:[a-f0-9]{32})$"
    )
    asset_family: str | None = Field(default=None, max_length=60, pattern=r"^[a-zA-Z0-9_-]+$")
    asset_id: str | None = Field(
        default=None,
        pattern=r"^(file:[a-f0-9]{24}|diy:[a-f0-9]{32}|snapshot:[a-f0-9]{64})$",
    )

    @classmethod
    def editor_fields(cls):
        return super().editor_fields() | {
            "source_asset_id", "asset_family", "parent_furniture_id", "size_reference",
            "placement_surface", "panorama_asset", "auto_name",
        }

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
        if self.elevation + self.height > RULES["maxTop"]:
            raise ValueError(diagnostic("furniture_height"))
        if self.white_template is not None:
            entry = WHITE_FURNITURE[self.white_template]
            if entry["kind"] != self.kind or self.asset_id or self.source_asset_id:
                # 手动换类或指定实物时，以实际家具为准。
                self.white_template = None
        if self.asset_id and self.asset_id.startswith("snapshot:"):
            source = self.panorama_asset
            self.use_id = (
                source.catalog_kind
                if source and source.snapshot == self.asset_id and source.catalog_kind in FURNITURE_USES
                else None
            )
        if self.use_id is not None:
            key = TEMPLATE_BY_ASSET.get(self.use_id)
            if (not key or WHITE_FURNITURE[key]["kind"] != self.kind
                    or (self.white_template and self.white_template != key)):
                raise ValueError(diagnostic("furniture_purpose_mismatch"))
        if self.kind == "model" and not (self.asset_id or self.white_template):
            raise ValueError(diagnostic("furniture_asset_required"))
        if self.kind == "custom" and self.asset_id:
            raise ValueError(diagnostic("diy_glb_conflict"))
        if (self.kind == "custom") != (self.diy is not None):
            raise ValueError(diagnostic("diy_design_mismatch"))
        return self


class Furnishing(StrictModel):
    items: list[Furniture] = Field(max_length=RULES["maxFurniture"])
    notes: list[str] = Field(max_length=20)

    @model_validator(mode="after")
    def limit_custom_parts(self):
        limit = RULES["maxDiyParts"]
        if sum(len(i.diy.parts) for i in self.items if i.diy) > limit:
            raise ValueError(diagnostic("diy_parts_limit", limit=limit))
        return self


class RoomIntent(StrictModel):
    room_id: RoomId
    intended_use: RoomKind
    excluded_furniture: list[FurnitureKind] = Field(max_length=len(get_args(FurnitureKind)))


class DesignIntent(StrictModel):
    style_only: StrictBool
    rooms: list[RoomIntent] = Field(max_length=MAX_ROOMS)

    @classmethod
    def for_saved_layout(cls, layout: Layout, previous=None):
        """仅在房间和用途都延续时保留原先排除的家具。"""
        if not layout.room_uses:
            return None
        excluded = {
            (entry.room_id, entry.intended_use): entry.excluded_furniture
            for entry in cls.model_validate(previous).rooms
        } if previous else {}
        return cls(style_only=False, rooms=[
            RoomIntent(
                room_id=key, intended_use=use, excluded_furniture=excluded.get((key, use), [])
            )
            for key, use in layout.room_uses.items()
        ])

    def by_room(self, layout: Layout) -> dict[str, RoomIntent]:
        indexed = {room.room_id: room for room in self.rooms}
        if len(indexed) != len(self.rooms) or indexed.keys() - {room.id for room in layout.rooms}:
            raise ValueError(diagnostic("design_room_reference"))
        if self.style_only and indexed:
            raise ValueError(diagnostic("design_style_only"))
        return indexed


class FurnishingPlan(Furnishing):
    design_intent: DesignIntent


class CustomStyleFurnishing(FurnishingPlan):
    render_style: Literal["natural", "cream", "modern"]
    wall_material: Literal[WALL_MATERIALS] | TextureReference
    floor_material: Literal[FLOOR_MATERIALS] | TextureReference


class JobOptions(StrictModel):
    output_language: OutputLanguage = "zh"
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
            raise PydanticCustomError("custom_style_required", diagnostic("custom_style_required"))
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
            raise ValueError(diagnostic("retry_conflict"))
        if self.reuse_structure and (
            {"model", "reasoning_effort", "recognition_mode"} & self.model_fields_set
        ):
            raise ValueError(diagnostic("retry_model_conflict"))
        return self


class ManualEditRequest(StrictModel):
    name: str = Field(min_length=1, max_length=120)
    layout: Layout
    furniture: Furnishing

    @model_validator(mode="after")
    def check_edit(self):
        require_stable_ids(self.layout, self.furniture)
        validate_furnishing(self.furniture, self.layout)
        furniture_ids = [f.edit_id for f in self.furniture.items if f.edit_id]
        if len(furniture_ids) != len(set(furniture_ids)):
            raise ValueError(diagnostic("duplicate_furniture_id"))
        furniture_by_id = {f.edit_id: f for f in self.furniture.items if f.edit_id}
        for item in [*self.furniture.items, *self.layout.presentation_layers]:
            parent = item.parent_furniture_id
            seen = {item.edit_id} if isinstance(item, Furniture) and item.edit_id else set()
            while parent:
                if parent in seen:
                    raise ValueError(diagnostic("furniture_link_cycle"))
                if parent not in furniture_by_id:
                    raise ValueError(diagnostic("furniture_link_missing"))
                seen.add(parent)
                parent = furniture_by_id[parent].parent_furniture_id
        if not self.name.strip():
            raise ValueError(diagnostic("revision_name_required"))
        outline = Polygon([(p.x, p.y) for p in self.layout.outline]).buffer(1e-6)
        for i, room in enumerate(self.layout.rooms):
            if not room.name.strip():
                raise ValueError(diagnostic("room_name_required"))
            shape = Polygon([(p.x, p.y) for p in room.polygon])
            for other in self.layout.rooms[:i]:
                if (
                    shape.intersection(
                        Polygon([(p.x, p.y) for p in other.polygon])
                    ).area
                    > 1e-6
                ):
                    raise ValueError(
                        diagnostic("room_boundary_overlap", room=room.name, other=other.name)
                    )
        for i, wall in enumerate(self.layout.walls):
            line = LineString([(wall.start.x, wall.start.y), (wall.end.x, wall.end.y)])
            if not outline.covers(line):
                raise StructureError("wall_outside", diagnostic("wall_outside", wall=wall.id))
            for other in self.layout.walls[:i]:
                previous = LineString(
                    [(other.start.x, other.start.y), (other.end.x, other.end.y)]
                )
                if line.intersection(previous).length > 1e-6:
                    raise StructureError("wall_overlap", diagnostic("wall_overlap", wall=wall.id, other=other.id))
        for opening in self.layout.openings:
            if opening.kind in {"door", "passage"} and opening.bottom != 0:
                raise ValueError(diagnostic("passage_elevation"))
        if len({light.id for light in self.layout.lights}) != len(self.layout.lights):
            raise ValueError(diagnostic("duplicate_light_id"))
        for light in self.layout.lights:
            if not light.name.strip() or not contains(
                Point(x=light.x, y=light.y), self.layout.outline
            ):
                raise ValueError(diagnostic("light_name_position", light=light.name))
        return self


class StructureConfirmation(StrictModel):
    layout: Layout
    reviewed: Literal[True]
    revision: str = Field(min_length=64, max_length=64)

    @model_validator(mode="after")
    def check_ids(self):
        require_stable_ids(self.layout)
        return self


def validate_furnishing(plan: Furnishing, layout: Layout) -> Furnishing:
    from shapely.ops import unary_union

    from .placement_geometry import footprint, walls_at_height

    rooms = {room.id: room for room in layout.rooms}
    polygons = {
        room.id: Polygon([(p.x, p.y) for p in room.polygon])
        for room in layout.rooms if not room.edit_hidden
    }
    available = unary_union(list(polygons.values())).buffer(1e-6)
    interiors = {key: polygon.buffer(1e-6) for key, polygon in polygons.items()}
    for item in plan.items:
        room = rooms.get(item.room_id)
        if not room:
            raise ValueError(diagnostic("furniture_room_missing", room=item.room_id))
        if item.edit_hidden:
            continue
        if room.edit_hidden:
            raise ValueError(diagnostic("furniture_room_hidden", kind=item.kind))
        shape = footprint(item)
        if interiors[item.room_id].covers(shape):
            continue
        if not contains(
            Point(x=item.x, y=item.y), room.polygon
        ) or not available.covers(shape):
            if all(contains(Point(x=x, y=y), room.polygon) for x, y in shape.exterior.coords):
                raise ValueError(diagnostic("furniture_crosses_recess", kind=item.kind))
            raise ValueError(
                diagnostic("furniture_outside", kind=item.kind, room=room.name)
            )
        if (
            shape.intersection(
                walls_at_height(layout, item.elevation, item.elevation + item.height)
            ).area
            > 1e-6
        ):
            raise ValueError(diagnostic("furniture_crosses_wall", kind=item.kind))
    return plan
