"""识别阶段只向模型请求原图结构，不要求填写人工编辑器的全部属性。"""

from typing import Literal

from pydantic import ConfigDict, Field

from .ai_contracts import (
    XY,
    LayoutExtraction,
    WallWire,
    unpack_layout,
)
from .input_quality import InputCheck, SourceImageRejected
from .project_ids import normalize_generated_ids
from .public_errors import diagnostic
from .schemas import MAX_ROOMS, Positive, RoomKind, StrictModel
from .spatial.rules import RULES


class RecognitionRoom(StrictModel):
    id: str = Field(min_length=1, max_length=40)
    name: str = Field(min_length=1, max_length=60)
    kind: RoomKind
    polygon: list[XY] = Field(min_length=3, max_length=RULES["maxRoomCorners"])
    balcony_type: Literal["unknown", "open", "enclosed"] = "unknown"
    floor_finish: Literal["default", "oak", "walnut", "tile", "stone"] = "default"


class RecognitionOpening(StrictModel):
    wall_id: str = Field(min_length=1, max_length=40)
    kind: Literal["door", "window", "passage"]
    offset: float = Field(ge=0, le=60)
    width: Positive
    height: float = Field(gt=0, le=4.5)
    bottom: float = Field(ge=0, le=3)
    hinge: Literal["start", "end"] = "start"
    swing: Literal["left", "right"] = "left"
    door_style: Literal["hinged", "double", "sliding"] = "hinged"
    door_material: Literal["wood", "glass"] = "wood"
    window_style: Literal["fixed", "casement", "sliding"] = "fixed"
    glass_type: Literal["clear", "frosted"] = "clear"


class RecognitionContract(StrictModel):
    model_config = ConfigDict(title="LayoutExtraction")
    input_check: InputCheck
    title: str = Field(min_length=1, max_length=80)
    confidence: float = Field(ge=0, le=1)
    scale_note: str = Field(max_length=800)
    warnings: list[str] = Field(max_length=30)
    outline: list[XY] = Field(max_length=RULES["maxOutlinePoints"], description="At least three vertices for usable inputs. Leave empty when rejected.")
    rooms: list[RecognitionRoom] = Field(max_length=MAX_ROOMS)
    walls: list[WallWire] = Field(max_length=RULES["maxWalls"])
    openings: list[RecognitionOpening] = Field(max_length=RULES["maxOpenings"])


class RecognitionExtraction(LayoutExtraction):
    model_config = ConfigDict(title="LayoutExtraction")
    input_check: InputCheck
    outline: list[XY] = Field(max_length=RULES["maxOutlinePoints"])


def validate_recognition(output):
    if output.input_check.status == "rejected":
        raise SourceImageRejected(output.input_check)
    layout = unpack_layout(output.model_dump(exclude={"input_check"}))
    if not layout.rooms or not layout.walls:
        raise ValueError(diagnostic("recognition_structure_missing"))
    normalize_generated_ids(layout)
    return layout
