"""Deterministic geometry calibration without credentials or a model download."""

from dataclasses import replace
from unittest.mock import AsyncMock

import numpy as np
import pytest
from PIL import Image

from backend.app.config import Settings
from backend.app.local_geometry import Axis, align_pixels, extract_axes
from backend.app.recognition_contract import RecognitionExtraction, validate_recognition
from backend.app.source_evidence import (
    PixelLayoutExtraction,
    alignment_from_evidence,
    pixel_wire,
)
from backend.app.workflows.recognition_nodes import (
    create_recognition_nodes,
    discard_geometry_prior,
)
from backend.tests.test_source_evidence import evidence


def pixels():
    source = evidence()
    return PixelLayoutExtraction.model_validate(
        {
            "input_check": source.input_check,
            "title": "测试",
            "confidence": 0.9,
            "scale_note": "",
            "warnings": [],
            "outline": source.outline_px,
            "rooms": [
                {
                    "id": "r",
                    "name": "客厅",
                    "kind": "living",
                    "polygon": [[22, 12], [178, 12], [178, 128], [22, 128]],
                }
            ],
            "walls": [
                {"id": str(i), "a": w.a, "b": w.b, "t": 4, "h": 2.8, "ext": True}
                for i, w in enumerate(source.walls_px)
            ],
            "openings": [
                {
                    "wall_id": "0",
                    "kind": "window",
                    "offset": 30,
                    "width": 20,
                    "height": 1.5,
                    "bottom": 0.8,
                }
            ],
        }
    )


def meters(output):
    alignment = alignment_from_evidence(evidence(), (200, 150))
    return validate_recognition(
        RecognitionExtraction.model_validate(pixel_wire(output, alignment))
    )


def test_mask_requires_visible_strokes_and_handles_non_square_resize(tmp_path):
    mask = np.zeros((150, 100), np.uint8)
    mask[10:130, 13:15] = 1
    mask[10:130, 33:35] = 1
    mask[80:84, 50:90] = 1
    source = np.full_like(mask, 255)
    source[mask == 1] = 0
    source[:, 33:35] = 255
    path = tmp_path / "source.png"
    Image.fromarray(source).resize((200, 150)).save(path)
    axes = extract_axes(path, mask)
    assert {tuple(map(tuple, a.segment())) for a in axes} == {
        ((28, 10), (28, 130)),
        ((100, 82), (180, 82)),
    }


def test_moves_connected_geometry_and_preserves_world_opening():
    original = pixels()
    changed, moves = align_pixels(original, [Axis(0, 28, 10, 130, 4)], 0.05, meters)
    assert len(moves) == 1
    assert original.outline[0] == [20, 10]
    assert changed.outline[0] == changed.walls[0].a == changed.walls[3].b == [28, 10]
    assert changed.rooms[0].polygon[0] == [30, 12]
    assert changed.openings[0].offset == 22


def test_ambiguous_or_invalid_wall_move_is_ignored():
    original = pixels()
    axis = Axis(0, 28, 10, 130, 4)
    assert not align_pixels(original, [axis, replace(axis, center=16)], 0.05, meters)[1]
    original.openings[0].offset = 4
    assert not align_pixels(original, [axis], 0.05, meters)[1]


def test_aperture_requires_unique_same_kind_and_keeps_width():
    box = {"kind": "window", "box": [53, 8, 73, 12]}
    axes = [Axis(0, 20, 10, 130, 4)]
    changed, moves = align_pixels(pixels(), axes, 0.05, meters, [box])
    assert (
        moves and changed.openings[0].offset == 33 and changed.openings[0].width == 20
    )
    for boxes in [[box, box], [dict(box, kind="door")]]:
        assert not align_pixels(pixels(), axes, 0.05, meters, boxes)[1]


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "model,available,status",
    [
        ("deepseek::deepseek-flash", True, "aligned"),
        ("deepseek::deepseek-flash", True, "sparse"),
        ("deepseek::deepseek-flash", False, "fallback"),
        ("gpt-test", True, None),
    ],
)
async def test_precise_provider_routing(tmp_path, model, available, status):
    settings = replace(Settings(), data_dir=tmp_path)
    work = settings.workspace("test")
    work.mkdir(parents=True)
    mask = np.zeros((150, 200), np.uint8)
    mask[10:130, 26:30] = 1
    if status != "sparse":
        mask[10:130, 178:182] = 1
    Image.fromarray(255 - mask * 255).save(work / "source.png")
    calls = {}

    async def run(state, role, skill, schema, payload, validate, **kwargs):
        calls[role] = payload
        data = evidence() if role == "source_evidence" else pixels()
        validate(data)
        return data.model_dump(), {}

    recognize, _, _ = create_recognition_nodes(
        settings,
        AsyncMock(),
        run,
        run_floorplan_evidence=lambda *_: (mask, {}) if available else None,
        outline_pixel_context=lambda *_: {},
    )
    result = await recognize(
        {
            "job_id": "test",
            "options": {
                "model": model,
                "recognition_mode": "precise",
                "collaboration": False,
            },
        }
    )
    assert "local_geometry" not in calls["source_evidence"]
    assert ("local_geometry" in calls["recognition_pixels"]) == (
        status in {"aligned", "sparse"}
    )
    assert result["source_alignment"].get("local_geometry", {}).get("status") == status
    assert result["layout"]["outline"][0]["x"] == pytest.approx(
        0.4 if status == "aligned" else 0
    )
    if status == "sparse":
        assert any("跳过自动校准" in m for m in result["layout"]["warnings"])
    if not available:
        assert any(
            "本地户型模型不可用" in message for message in result["layout"]["warnings"]
        )


@pytest.mark.parametrize("transpose", [True, False])
def test_pale_walls_require_contrast_on_both_sides(tmp_path, transpose):
    mask = np.zeros((128, 128), np.uint8)
    gray = np.full_like(mask, 245)
    for x in [0, 20, 40, 60, 80]:
        mask[15:115, x : x + 5] = 1
        gray[15:115, x : x + 5] = 200
    gray[:, 45:54] = 200  # the edge of a shaded region
    gray[:, 60:65] = 240  # low-contrast noise
    gray[:, 70:90] = 200  # flat background
    if transpose:
        mask, gray = mask.T, gray.T
    src = tmp_path / "plan.png"
    Image.fromarray(gray).save(src)
    assert extract_axes(src, mask) == [Axis(int(transpose), 22.5, 15, 115, 5)]


def test_shared_window_evidence_does_not_snap_parallel_openings():
    original = pixels()
    original.walls.append(
        original.walls[0].model_copy(
            update={"id": "parallel", "a": [20, 14], "b": [180, 14], "ext": False}
        )
    )
    original.openings.append(
        original.openings[0].model_copy(update={"wall_id": "parallel"})
    )
    boxes = [{"kind": "window", "box": [53, 10, 73, 14]}]
    assert not align_pixels(original, [Axis(0, 20, 10, 130, 4)], 0.05, meters, boxes)[1]


def test_short_piece_cannot_pull_long_collinear_wall():
    original = pixels()
    original.walls[3].b = [20, 100]
    original.walls.append(
        original.walls[3].model_copy(
            update={"id": "extension", "a": [20, 100], "b": [20, 10]}
        )
    )
    assert not align_pixels(original, [Axis(0, 28, 100, 130, 4)], 0.05, meters)[1]


def test_reversed_window_keeps_world_position_after_perpendicular_snap():
    original = pixels()
    wall = original.walls[0]
    wall.a, wall.b = wall.b, wall.a
    changed, moves = align_pixels(original, [Axis(0, 174, 10, 130, 4)], 0.05, meters)
    assert moves
    assert changed.walls[0].a[0] - changed.openings[0].offset == 150


@pytest.mark.parametrize(
    "provider,axes,agreements,conflicts,missing,discard",
    [
        ("deepseek", 1, 0, 4, 6, True),
        ("deepseek", 1, 0, 3, 3, True),
        ("deepseek", 1, 1, 4, 6, False),
        ("deepseek", 1, 0, 2, 6, False),
        ("deepseek", 1, 0, 4, 2, False),
        ("deepseek", 0, 0, 4, 6, False),
        ("codex", 1, 0, 4, 6, False),
        ("codex", 2, 6, 0, 1, True),
    ],
)
def test_geometry_prior_requires_corroboration(
    provider, axes, agreements, conflicts, missing, discard
):
    checks = {axis: [{}] for axis in ("vertical", "horizontal")[:axes]}
    review = {
        "agreement_count": agreements,
        "conflict_count": conflicts,
        "possible_missing_count": missing,
    }
    assert discard_geometry_prior(provider, checks, review) is discard
