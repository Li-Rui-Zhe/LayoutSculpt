"""Compact AI transport and atomic, evidence-labelled structure corrections.

The saved Layout contract stays unchanged. Coordinates are never rounded,
snapped, simplified, or inferred by this transport layer.
"""

from typing import Annotated, Literal

from pydantic import Field

from .architecture import validate_generated_structure
from .consistency import structure_hash
from .input_quality import InputCheck, SourceImageRejected
from .project_ids import normalize_generated_ids
from .public_errors import diagnostic
from .review_diagnostics import StructureError
from .schemas import MAX_ROOMS, Layout, LightFixture, Number, Opening, Room, StrictModel
from .spatial.rules import RULES

XY = Annotated[list[Number], Field(min_length=2, max_length=2)]
CHECKS = {"outline", "scale", "rooms", "walls", "openings", "access"}


class RoomWire(Room):
    polygon: list[XY] = Field(min_length=3, max_length=RULES["maxRoomCorners"])


class WallWire(StrictModel):
    id: str = Field(min_length=1, max_length=40)
    a: XY = Field(description="Wall centerline start [x,y] in meters")
    b: XY = Field(description="Wall centerline end [x,y] in meters")
    t: float = Field(ge=0.06, le=0.6, description="Wall thickness in meters")
    h: float = Field(ge=0.3, le=4.5, description="Actual height in meters. Preserve low balcony guards.")
    ext: bool = Field(description="True for an exterior wall")
    boundary_type: Literal["wall", "parapet", "glass_railing", "glazing"] = Field(default="wall", description="Solid wall, low parapet, glass railing or enclosure glazing based on visible evidence.")
    sill_height: float = Field(default=0, ge=0, le=4.5, description="Height of the solid base below glass, already included in h")
    finish: Literal["default", "white", "cream", "sage", "gray"] = "default"


class LayoutExtraction(StrictModel):
    title: str = Field(min_length=1, max_length=80)
    confidence: float = Field(ge=0, le=1)
    scale_note: str = Field(max_length=800)
    warnings: list[str] = Field(max_length=30)
    outline: list[XY] = Field(min_length=3, max_length=RULES["maxOutlinePoints"])
    rooms: list[RoomWire] = Field(max_length=MAX_ROOMS)
    walls: list[WallWire] = Field(max_length=RULES["maxWalls"])
    openings: list[Opening] = Field(max_length=RULES["maxOpenings"])
    lights: list[LightFixture] = Field(default_factory=list, max_length=RULES["maxLights"])


def point_dict(xy):
    return {"x": xy[0], "y": xy[1]}


def room_dict(room):
    data = room.model_dump()
    data["polygon"] = [point_dict(p) for p in room.polygon]
    return data


def wall_dict(wall):
    return {
        "id": wall.id,
        "start": point_dict(wall.a),
        "end": point_dict(wall.b),
        "thickness": wall.t,
        "height": wall.h,
        "exterior": wall.ext,
        "boundary_type": wall.boundary_type,
        "sill_height": wall.sill_height,
        "finish": wall.finish,
    }


def unpack_layout(wire):
    raw = wire if isinstance(wire, dict) else wire.model_dump()
    if "input_check" in raw:
        check = InputCheck.model_validate(raw["input_check"])
        if check.status == "rejected":
            raise SourceImageRejected(check)
        wire = {key: value for key, value in raw.items() if key != "input_check"}
    wire = LayoutExtraction.model_validate(wire) if isinstance(wire, dict) else wire
    data = wire.model_dump()
    data.update(
        outline=[point_dict(p) for p in wire.outline],
        rooms=[room_dict(r) for r in wire.rooms],
        walls=[wall_dict(w) for w in wire.walls],
    )
    layout = Layout.model_validate(data)
    validate_generated_structure(layout)
    return layout


def pack_layout(layout):
    layout = Layout.model_validate(layout) if isinstance(layout, dict) else layout
    # 展示陈设不属于识别结构，也不需要发送给 AI。
    data = layout.model_dump(exclude={"presentation_layers", "dimension_basis", "room_uses"})
    data["outline"] = [[p.x, p.y] for p in layout.outline]
    data["rooms"] = [
        {**r.model_dump(), "polygon": [[p.x, p.y] for p in r.polygon]}
        for r in layout.rooms
    ]
    data["walls"] = [
        {
            "id": w.id,
            "a": [w.start.x, w.start.y],
            "b": [w.end.x, w.end.y],
            "t": w.thickness,
            "h": w.height,
            "ext": w.exterior,
            "boundary_type": w.boundary_type,
            "sill_height": w.sill_height,
            "finish": w.finish,
        }
        for w in layout.walls
    ]
    return LayoutExtraction.model_validate(data).model_dump()


class RoomChange(StrictModel):
    action: Literal["add", "update", "delete"]
    id: str = Field(min_length=1, max_length=40)
    value: RoomWire | None
    evidence: str = Field(min_length=1, max_length=240)


class WallChange(StrictModel):
    action: Literal["add", "update", "delete"]
    id: str = Field(min_length=1, max_length=40)
    value: WallWire | None
    evidence: str = Field(min_length=1, max_length=240)


class OpeningChange(StrictModel):
    wall_id: str = Field(min_length=1, max_length=40)
    values: list[Opening] = Field(
        max_length=RULES["maxOpenings"], description="All openings of this wall. Use [] only to remove all of them."
    )
    evidence: str = Field(min_length=1, max_length=240)


class OutlineChange(StrictModel):
    points: list[XY] = Field(min_length=3, max_length=RULES["maxOutlinePoints"])
    evidence: str = Field(min_length=1, max_length=240)


class LayoutReviewPatch(StrictModel):
    base_revision: str = Field(min_length=64, max_length=64)
    checks: list[
        Literal["outline", "scale", "rooms", "walls", "openings", "access"]
    ] = Field(min_length=6, max_length=6)
    summary: str = Field(min_length=1, max_length=400)
    warnings: list[str] = Field(max_length=20)
    outline: OutlineChange | None = None
    rooms: list[RoomChange] = Field(default_factory=list, max_length=MAX_ROOMS)
    walls: list[WallChange] = Field(default_factory=list, max_length=RULES["maxWalls"])
    openings: list[OpeningChange] = Field(default_factory=list, max_length=RULES["maxOpenings"])
    confidence: float | None = Field(default=None, ge=0, le=1)
    scale_note: str | None = Field(default=None, min_length=1, max_length=800)


def apply_review_patch(layout, patch):
    proposed = validate_review_patch(layout, patch)
    normalize_generated_ids(proposed, layout)
    return proposed


def validate_review_patch(layout, patch):
    """Keep patch IDs until all checks referencing the model's changes are done."""
    patch = (
        LayoutReviewPatch.model_validate(patch) if isinstance(patch, dict) else patch
    )
    if patch.base_revision != structure_hash(layout):
        raise StructureError("revision_mismatch", diagnostic("revision_mismatch"))
    if set(patch.checks) != CHECKS:
        raise StructureError("checks_incomplete", diagnostic("checks_incomplete"))
    data = layout.model_dump()
    for key, changes, convert in (
        ("rooms", patch.rooms, room_dict),
        ("walls", patch.walls, wall_dict),
    ):
        objects = {item["id"]: item for item in data[key]}
        seen = set()
        for change in changes:
            if change.id in seen or not change.evidence.strip():
                raise StructureError("change_invalid", diagnostic("change_invalid", section=key, id=change.id))
            seen.add(change.id)
            if change.action == "add":
                if change.id in objects:
                    raise StructureError("change_id_taken", diagnostic("change_id_taken", section=key, id=change.id))
            elif change.id not in objects:
                raise StructureError("change_id_missing", diagnostic("change_id_missing", section=key, id=change.id))
            if change.action == "delete":
                if change.value is not None:
                    raise ValueError(diagnostic("delete_with_value"))
                del objects[change.id]
                if key == "rooms":
                    data["room_uses"].pop(change.id, None)
            else:
                if change.value is None or change.value.id != change.id:
                    raise StructureError("change_id_mismatch", diagnostic("change_id_mismatch"))
                replacement = convert(change.value)
                if change.action == "update":
                    # 结构复核只修正建筑信息，不能用模型的默认值覆盖人工装修和编辑属性。
                    geometry_keys = (
                        ("id", "name", "kind", "polygon", "balcony_type")
                        if key == "rooms"
                        else ("id", "start", "end", "thickness", "height", "exterior", "boundary_type", "sill_height")
                    )
                    replacement = {
                        **objects[change.id],
                        **{k: replacement[k] for k in geometry_keys},
                    }
                objects[change.id] = replacement
        data[key] = list(objects.values())
    if patch.outline:
        if not patch.outline.evidence.strip():
            raise ValueError(diagnostic("change_outline_evidence"))
        data["outline"] = [point_dict(p) for p in patch.outline.points]
    seen = set()
    known_walls = {w.id for w in layout.walls} | {w["id"] for w in data["walls"]}
    for change in patch.openings:
        if (
            change.wall_id in seen
            or change.wall_id not in known_walls
            or not change.evidence.strip()
        ):
            raise StructureError("opening_change_invalid", diagnostic("opening_change_invalid"))
        if any(o.wall_id != change.wall_id for o in change.values):
            raise StructureError("opening_wall_mismatch", diagnostic("opening_wall_mismatch"))
        seen.add(change.wall_id)
        data["openings"] = [
            o for o in data["openings"] if o["wall_id"] != change.wall_id
        ] + [o.model_dump() for o in change.values]
    if patch.confidence is not None:
        data["confidence"] = patch.confidence
    if patch.scale_note is not None:
        data["scale_note"] = patch.scale_note
    # Keep every warning. Reaching the bound asks the model to consolidate its
    # additions rather than silently dropping uncertainty from the recognition.
    data["warnings"] = list(dict.fromkeys(layout.warnings + patch.warnings))
    proposed = Layout.model_validate(data)
    if not proposed.rooms or not proposed.walls:
        raise ValueError(diagnostic("review_empty_layout"))
    validate_generated_structure(proposed)
    return proposed
