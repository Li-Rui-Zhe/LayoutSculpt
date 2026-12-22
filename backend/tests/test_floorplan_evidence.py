import json
import sys
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import Mock

import numpy as np
import pytest
from langgraph.checkpoint.serde.jsonplus import JsonPlusSerializer
from PIL import Image

from backend.app.floorplan_evidence import (
    compare_floorplan_mask,
    run_floorplan_evidence,
    select_wall_repair_targets,
)
from backend.app.floorplan_inference import (
    REFERENCE_OUTPUT,
    image_tensor,
    opening_components,
    predict,
    recover_windows,
    refined_mask,
    supported_fragment,
)
from backend.app.floorplan_inference import main as run_worker


def test_opening_components_preserve_edges_and_separate_rows():
    mask = np.zeros((12, 24), dtype=np.uint8)
    mask[:3, -10:] = 2
    mask[1:4, :10] = 2
    mask[-3:, -10:] = 3
    mask.flags.writeable = False
    assert opening_components(mask) == [
        (30, "window", (14, 0, 24, 3)),
        (30, "window", (0, 1, 10, 4)),
        (30, "door", (14, 9, 24, 12)),
    ]


def test_refinement_preserves_small_openings_beyond_the_first_forty():
    reference = np.zeros((128, 128), dtype=np.uint8)
    for index in range(40):
        row, col = divmod(index, 8)
        top, left = row * 12, col * 14
        reference[top : top + 4, left : left + 10] = 2 + index % 2
    logits = np.zeros((4, 128, 128), dtype=np.float32)
    logits[2, reference == 2] = 10
    logits[3, reference == 3] = 10
    reference[90:93, 10:19] = 3
    reference[100:103, 20:29] = 2
    assert len(opening_components(reference)) == 42
    assert np.array_equal(refined_mask(logits, logits, reference), reference)


@pytest.mark.parametrize("label", [2, 3])
def test_jamb_drift_keeps_frame_and_repairs_inner_gap(label):
    reference = np.zeros((128, 128), dtype=np.uint8)
    reference[20:26, 10:40] = label
    reference[21:25, 20:23] = 0
    logits = np.zeros((4, 128, 128), dtype=np.float32)
    logits[label, 20:26, 11:41] = 10
    result = refined_mask(logits, logits, reference)
    assert (result[20:26, 10:40] == label).all()
    assert np.count_nonzero(result) == 180
    assert not reference[22, 21]


def test_compact_fragment_cannot_create_a_door_at_a_wall_junction():
    reference = np.zeros((128, 128), dtype=np.uint8)
    reference[10:15, 12:16] = 3
    reference[60:70, 10:100] = 3
    logits = np.zeros((4, 128, 128), dtype=np.float32)
    logits[3, 10:22, 10:17] = 10
    logits[3, 60:70, 10:100] = 10
    assert np.array_equal(refined_mask(logits, logits, reference), reference)


def test_door_scale_rejects_only_fragments_small_in_both_dimensions():
    reference = np.zeros((128, 128), dtype=np.uint8)
    for top in (10, 30, 50):
        reference[top : top + 10, 10:58] = 3
    baseline = opening_components(reference)
    reference[80:82, 10:30] = 3
    refined = reference.copy()
    refined[80:90, :10] = 1
    refined[80:90, 50:] = 1
    refined[80:84, 10:50] = 3
    assert not supported_fragment((10, 80, 30, 84), baseline, reference, refined)
    assert supported_fragment((10, 80, 50, 84), baseline, reference, refined)
    assert supported_fragment((10, 80, 30, 90), baseline, reference, refined)


@pytest.mark.parametrize("vertical", [False, True])
def test_door_fragment_requires_support_at_both_ends_when_scale_is_known(vertical):
    reference = np.zeros((128, 128), dtype=np.uint8)
    for top in (10, 30, 50):
        reference[top : top + 4, 10:30] = 3
    reference[80:82, 45:53] = 3
    refined = reference.copy()
    refined[80:84, 40:60] = 3
    refined[80:84, 62:90] = 1
    refined[80:84, :15] = 1
    box = (40, 80, 60, 84)
    if vertical:
        reference, refined = reference.T, refined.T
        box = (80, 40, 84, 60)
    baseline = opening_components(reference)
    assert not supported_fragment(box, baseline, reference, refined)
    wall = refined.T if vertical else refined
    wall[80:84, 30:38] = 1
    assert supported_fragment(box, baseline, reference, refined)


def test_refinement_keeps_adjacent_windows_separate():
    reference = np.zeros((128, 128), dtype=np.uint8)
    reference[10:16, 20:42] = 2
    reference[10:16, 43:65] = 2
    reference[60:66, 30:54] = 3
    reference[60:66, 36:54:7] = 0
    logits = np.zeros((4, 128, 128), dtype=np.float32)
    logits[2, 10:16, 20:65] = 10
    logits[3, 60:66, 30:54] = 10
    result = refined_mask(logits, logits, reference)
    assert np.array_equal(result == 2, reference == 2)
    assert (result[60:66, 30:54] == 3).all()


def test_refinement_reverts_large_door_shift_despite_matching_walls():
    reference = np.zeros((128, 128), dtype=np.uint8)
    reference[20:30] = 1
    reference[20:30, 45:63] = 3
    logits = np.zeros((4, 128, 128), dtype=np.float32)
    logits[1, 20:30] = 10
    logits[3, 20:30, 50:68] = 20
    assert np.array_equal(refined_mask(logits, logits, reference), reference)


def test_refinement_requires_both_views_to_add_a_door():
    reference = np.zeros((128, 128), dtype=np.uint8)
    reference[20:24, 40:60] = 3
    reference[20:24, 46:60:7] = 0
    logits = np.zeros((4, 128, 128), dtype=np.float32)
    logits[3, 20:24, 40:60] = 10
    result = refined_mask(logits, np.zeros_like(logits), reference)
    assert np.array_equal(result, reference)


def test_equal_door_counts_at_different_locations_do_not_confirm_an_addition():
    reference = np.zeros((128, 128), dtype=np.uint8)
    reference[20:24, 40:60] = 3
    reference[20:24, 46:60:7] = 0
    forward = np.zeros((4, 128, 128), dtype=np.float32)
    mirrored = np.zeros_like(forward)
    forward[3, 20:24, 40:60] = 10
    mirrored[3, 64:68, 40:60] = 5
    assert np.array_equal(refined_mask(forward, mirrored, reference), reference)


def test_two_views_do_not_create_a_door_in_an_empty_passage():
    reference = np.zeros((128, 128), dtype=np.uint8)
    logits = np.zeros((4, 128, 128), dtype=np.float32)
    logits[3, 20:24, 40:60] = 10
    assert np.array_equal(refined_mask(logits, logits, reference), reference)


def test_window_centre_drift_is_restored_locally():
    reference = np.zeros((128, 128), dtype=np.uint8)
    reference[20:24, 40:60] = 2
    logits = np.zeros((4, 128, 128), dtype=np.float32)
    logits[2, 20:24, 41:61] = 10
    logits[1, 80:84, 40:60] = 10
    result = refined_mask(logits, logits, reference)
    assert np.array_equal(result == 2, reference == 2)
    assert (result[80:84, 40:60] == 1).all()


def test_refinement_preserves_small_door_and_keeps_unrelated_wall_improvement():
    reference = np.zeros((128, 128), dtype=np.uint8)
    reference[20:24, 30:38] = 3
    reference[60:70, 10:100] = 3
    logits = np.zeros((4, 128, 128), dtype=np.float32)
    logits[3, 60:70, 10:100] = 10
    logits[1, 90:94, 40:60] = 10
    result = refined_mask(logits, logits, reference)
    assert np.array_equal(result == 3, reference == 3)
    assert (result[90:94, 40:60] == 1).all()


@pytest.mark.parametrize("vertical", [False, True])
def test_refinement_keeps_door_position_when_one_jamb_moves_a_pixel(vertical):
    reference = np.zeros((128, 128), dtype=np.uint8)
    reference[20:29, 20:57] = 3
    logits = np.zeros((4, 128, 128), dtype=np.float32)
    logits[3, 20:29, 21:57] = 10
    if vertical:
        reference = reference.T
        logits = logits.transpose(0, 2, 1)
    assert np.array_equal(refined_mask(logits, logits, reference), reference)


@pytest.fixture
def window_plan():
    pixels = np.full((128, 128), 255, dtype=np.uint8)
    mask = np.zeros_like(pixels)
    for top in (10, 50, 90):
        pixels[top : top + 8, 8:19] = 0
        pixels[top : top + 8, 53:63] = 0
        pixels[top : top + 2, 22:50] = 0
        pixels[top + 6 : top + 8, 22:50] = 0
        if top != 90:
            mask[top : top + 8, 22:50] = 2
    return pixels, mask


@pytest.mark.parametrize("vertical", [False, True])
def test_only_dual_output_recovers_matching_window(window_plan, vertical):
    pixels, mask = window_plan
    expected = mask.copy()
    expected[90:98, 22:50] = 2
    if vertical:
        pixels, mask, expected = pixels.T, mask.T, expected.T
    image = Image.fromarray(pixels).convert("RGB")
    runtime = Mock()
    session = runtime.InferenceSession.return_value
    session.get_providers.return_value = ["CPUExecutionProvider"]
    session.get_inputs.return_value = [
        SimpleNamespace(type="tensor(float)", shape=[1, 3, 128, 128], name="image")
    ]
    session.get_outputs.return_value = [
        SimpleNamespace(name="logits"),
        SimpleNamespace(name=REFERENCE_OUTPUT),
    ]
    logits = np.zeros((1, 4, 128, 128), dtype=np.float32)
    logits[0, 2, mask == 2] = 10
    session.run.side_effect = [[logits], [logits, logits], [logits[:, :, :, ::-1]]]
    assert np.array_equal(predict(runtime, "structure.onnx", image), mask)
    assert np.array_equal(predict(runtime, "LayoutLens.onnx", image), expected)


@pytest.mark.parametrize(
    "case",
    [
        "no_anchor",
        "one_wall",
        "single_line",
        "window",
        "crossing",
        "two_doors",
        "small",
    ],
)
def test_window_recovery_skips_ambiguous_symbols(window_plan, case):
    pixels, mask = window_plan
    if case == "no_anchor":
        mask.fill(0)
    elif case == "one_wall":
        pixels[90:98, 53:63] = 255
    elif case == "single_line":
        pixels[90:92, 22:50] = 255
    elif case == "window":
        mask[90:98, 50:62] = 2
    elif case == "crossing":
        mask[90:98, 22:60] = 3
    elif case == "two_doors":
        mask[90:98, 22:34] = 3
        mask[90:98, 36:50] = 3
    elif case == "small":
        mask[90:98, 22:30] = 3
    mask.flags.writeable = False
    tensor = image_tensor(Image.fromarray(pixels).convert("RGB"), 128, 128)
    assert np.array_equal(recover_windows(mask, tensor), mask)


@pytest.mark.parametrize("second_anchor", [False, True])
def test_recovered_window_cannot_itself_justify_replacing_door(
    window_plan, second_anchor
):
    pixels, mask = window_plan
    if not second_anchor:
        mask[50:58] = 0
    mask[90:98, 23:49] = 3
    mask.flags.writeable = False
    tensor = image_tensor(Image.fromarray(pixels).convert("RGB"), 128, 128)
    expected = mask.copy()
    expected[50:58, 22:50] = 2
    if second_anchor:
        expected[90:98, 22:50] = 2
    assert np.array_equal(recover_windows(mask, tensor), expected)


def test_refined_worker_reverses_the_mirror_before_combining_views():
    runtime = Mock()
    session = runtime.InferenceSession.return_value
    session.get_providers.return_value = ["CPUExecutionProvider"]
    session.get_inputs.return_value = [
        SimpleNamespace(type="tensor(float)", shape=[1, 3, 128, 128], name="image")
    ]
    session.get_outputs.return_value = [
        SimpleNamespace(name="logits"),
        SimpleNamespace(name=REFERENCE_OUTPUT),
    ]
    raw = np.zeros((1, 4, 128, 128), dtype=np.float32)
    raw[:, 3, 20:24, 16:28] = 10
    raw[:, 3, 20:24, 22] = 0
    mirrored = np.zeros_like(raw)
    mirrored[:, 3, 20:24, 100:112] = 12
    forward_logits = raw.copy()
    forward_logits[:, 3, 20:24, 16:28] = 3
    session.run.side_effect = [[forward_logits, raw], [mirrored]]
    image = Image.new("RGB", (128, 128), "white")
    image.putpixel((0, 0), (0, 0, 0))
    result = predict(runtime, "LayoutLens.onnx", image)
    assert (result[20:24, 16:28] == 3).all()
    assert not result[:, 100:112].any()
    forward, flipped = session.run.call_args_list
    assert np.array_equal(
        forward.args[1]["image"][:, :, :, ::-1], flipped.args[1]["image"]
    )


@pytest.mark.parametrize("device_args", [[], ["--device", "auto"], ["--device", "cpu"]])
def test_worker_only_uses_cpu_with_legacy_options(
    device_args, tmp_path, monkeypatch, capsys
):
    source, output = tmp_path / "source.png", tmp_path / "mask.png"
    Image.new("RGBA", (128, 128), (0, 0, 0, 0)).save(source)
    runtime = Mock()
    session = runtime.InferenceSession.return_value
    session.get_providers.return_value = ["CPUExecutionProvider"]
    session.get_inputs.return_value = [
        SimpleNamespace(type="tensor(float)", shape=[1, 3, 128, 128], name="image")
    ]
    logits = np.zeros((1, 4, 128, 128), dtype=np.float32)
    logits[:, 1] = 10
    session.run.return_value = [logits]
    monkeypatch.setitem(sys.modules, "onnxruntime", runtime)
    monkeypatch.setenv("STUDIO_FLOORPLAN_DEVICE", "auto")
    model = tmp_path / "model.onnx"
    model.touch()
    monkeypatch.setattr(
        sys, "argv", ["worker", str(model), str(source), str(output), *device_args]
    )

    run_worker()

    assert np.all(session.run.call_args.args[1]["image"] > 0)
    runtime.InferenceSession.assert_called_once_with(
        str(model),
        sess_options=runtime.SessionOptions.return_value,
        providers=["CPUExecutionProvider"],
    )
    assert json.loads(capsys.readouterr().out)["provider"] == "CPUExecutionProvider"
    with Image.open(output) as mask:
        assert mask.mode == "P" and np.all(np.asarray(mask) == 1)


def test_missing_model_or_runtime_leaves_existing_recognition_usable(
    tmp_path, monkeypatch
):
    model = tmp_path / "structure.onnx"
    monkeypatch.setenv("STUDIO_FLOORPLAN_MODEL", str(model))
    monkeypatch.setenv("STUDIO_FLOORPLAN_PYTHON", str(tmp_path / "missing-python"))
    source = tmp_path / "source.png"
    Image.new("RGB", (128, 128), "white").save(source)
    assert run_floorplan_evidence(tmp_path, source) is None
    model.touch()
    assert run_floorplan_evidence(tmp_path, source) is None


@pytest.mark.parametrize("invalid", [False, True])
def test_default_model_selection_and_invalid_mask_fallback(
    tmp_path, monkeypatch, invalid
):
    folder = tmp_path / "floorplan-model"
    folder.mkdir()
    preferred = folder / "LayoutLens.onnx"
    original = folder / "structure.onnx"
    preferred.touch()
    original.touch()
    monkeypatch.delenv("STUDIO_FLOORPLAN_MODEL", raising=False)
    calls = []

    def run(command, *, timeout, **kwargs):
        model = Path(command[2])
        calls.append(model)
        assert 0 < timeout <= 45
        mask = Image.new("P", (20, 20))
        if model == original or not invalid:
            mask.putpixel((2, 3), 1)
        mask.save(command[4])
        return SimpleNamespace(stdout=b'{"provider":"CPUExecutionProvider"}')

    monkeypatch.setattr("backend.app.floorplan_evidence.subprocess.run", run)
    source = tmp_path / "source.png"
    _, metadata = run_floorplan_evidence(tmp_path, source)
    assert calls == ([preferred, original] if invalid else [preferred])
    assert metadata["model"] == calls[-1].name
    assert metadata["fallback"] is invalid
    monkeypatch.setenv("STUDIO_FLOORPLAN_MODEL", str(original))
    _, metadata = run_floorplan_evidence(tmp_path, source)
    assert calls[-1] == original
    assert metadata["model"] == "custom" and not metadata["fallback"]
    monkeypatch.setenv("STUDIO_FLOORPLAN_MODEL", str(tmp_path / "missing.onnx"))
    assert run_floorplan_evidence(tmp_path, source) is None


def test_opening_requires_positive_disagreement_and_cannot_block():
    mask = np.zeros((128, 128), dtype=np.uint8)
    layout = {
        "walls": [{"id": "W1", "start": {"x": 0, "y": 1}, "end": {"x": 10, "y": 1}}],
        "openings": [{"wall_id": "W1", "offset": 2, "width": 4, "kind": "window"}],
    }
    alignment = {
        "origin_px": [20, 10],
        "meters_per_pixel": 0.1,
        "image_width": 256,
        "image_height": 128,
    }
    assert compare_floorplan_mask(mask, layout, alignment) == []
    mask[18:23, 20:41] = 1
    (finding,) = compare_floorplan_mask(mask, layout, alignment)
    assert finding["blocking"] is False
    assert finding["box"] == [32, 16, 88, 24]
    serializer = JsonPlusSerializer()
    assert serializer.loads_typed(serializer.dumps_typed(finding)) == finding
    mask[18:23, 20:41] = 2
    assert compare_floorplan_mask(mask, layout, alignment) == []


def test_wall_repair_keeps_real_gaps_and_defers_apertures_and_nearby_strokes():
    mask = np.zeros((180, 200), dtype=np.uint8)
    frame = {
        "origin_px": [0, 0],
        "meters_per_pixel": 0.025,
        "image_width": 200,
        "image_height": 180,
    }
    layout = {
        "walls": [
            {
                "start": {"x": 0.5, "y": y * 0.025},
                "end": {"x": 4.5, "y": y * 0.025},
                "thickness": 0.15,
            }
            for y in (20, 40, 70)
        ]
    }
    for y in (20, 40, 70, 100):
        mask[y - 2 : y + 3, 20:181] = 1
    mask[148:153, 20:181] = 3
    findings = [
        {"span_px": [[25, y], [175, y]], "blocking": True} for y in (44, 100, 125, 150)
    ]

    targets, manual = select_wall_repair_targets(mask, layout, frame, findings)
    assert targets == [findings[1]]
    assert [f["reason"] for f in manual] == [
        "near_existing_wall",
        "unconfirmed_wall",
        "opening_supported",
    ]
    assert all(f["blocking"] for f in manual)

    mask[:75] = 0
    targets, _ = select_wall_repair_targets(mask, layout, frame, findings)
    assert targets == findings[1:3]

    layout["walls"][1]["thickness"] = 0.25
    mask[29:52, 78:83] = 1
    perpendicular = {"span_px": [[80, 29], [80, 51]], "blocking": True}
    targets, _ = select_wall_repair_targets(mask, layout, frame, [perpendicular])
    assert targets == [perpendicular]


def test_crop_budget_keeps_cloud_context_and_flags_strong_disagreements():
    from backend.app.opening_review import cloud_opening_context, plan_opening_review
    from backend.app.source_evidence import DetailRegion, ImageOpening
    from backend.tests.test_source_evidence import evidence

    original = evidence()
    original.regions = [
        DetailRegion(box=coords, reason="原图区域待复核")
        for coords in ([20, 20, 100, 90], [20, 100, 60, 140], [150, 50, 190, 100])
    ]
    original.openings_px = [
        ImageOpening(kind="door", a=[45, 30], b=[75, 30], certainty="clear")
    ]
    mask = np.zeros((150, 200), dtype=np.uint8)
    mask[29:33, 44:77] = 2
    mask[125:130, 105:125] = 3
    regions, report, deferred = plan_opening_review(original, mask, (200, 150))
    assert regions == original.regions
    assert report["new_crop_count"] == 0
    assert deferred == {0}
    assert report["possible_missing_count"] == 1
    hints = cloud_opening_context(report)
    assert [hint["hypothesis"] for hint in hints] == [
        "本地像素支持窗",
        "本地像素支持门",
    ]
    assert hints[1]["first_read"] == "此处未定位洞口"

    original.regions = original.regions[:1]
    regions, report, deferred = plan_opening_review(original, mask, (200, 150))
    assert regions == original.regions
    assert report["new_crop_count"] == 0
    assert report["selected_count"] == 2
    assert deferred == {0}
    assert [hint["first_read"] for hint in cloud_opening_context(report)] == [
        "门",
        "此处未定位洞口",
    ]


@pytest.mark.parametrize("vertical", [False, True])
def test_uncertain_span_keeps_door_window_boundary_as_hint_only(vertical):
    from backend.app.opening_review import opening_review_bounds, plan_opening_review
    from backend.app.source_evidence import ImageOpening
    from backend.tests.test_source_evidence import evidence

    original = evidence()
    mask = np.zeros((100, 100), dtype=np.uint8)
    mask[18:23, 10:55] = 3
    mask[18:23, 56:81] = 2
    start, end = [60, 40], [160, 40]
    if vertical:
        mask = mask.T
        start, end = end[::-1], start[::-1]
    opening = ImageOpening(kind="window", a=start, b=end, certainty="uncertain")
    original.openings_px = [opening]
    regions, report, deferred = plan_opening_review(original, mask, (200, 200))
    assert regions == original.regions
    assert not deferred
    door, window = report["mixed_openings"][0]
    assert door["kind"] == "door" and window["kind"] == "window"
    assert door["box"] == ([36, 20, 46, 110] if vertical else [20, 36, 110, 46])
    assert window["box"] == ([36, 112, 46, 162] if vertical else [112, 36, 162, 46])
    alignment = {"local_segmentation": {"opening_review": report}}
    target = {"code": "opening_mismatch", "expected_kind": "door", "box": door["box"]}
    assert opening_review_bounds(target, alignment) == (
        (36, 20, 46, 162) if vertical else (20, 36, 162, 46)
    )
    target["expected_kind"] = "passage"
    assert opening_review_bounds(target, alignment) == door["box"]

    for kind, certainty in [("passage", "uncertain"), ("window", "clear")]:
        original.openings_px = [opening.model_copy(update={"kind": kind, "certainty": certainty})]
        assert not plan_opening_review(original, mask, (200, 200))[1]["mixed_openings"]

    original.openings_px = [opening]
    if vertical:
        mask[50:61] = 1
    else:
        mask[:, 50:61] = 1
    assert not plan_opening_review(original, mask, (200, 200))[1]["mixed_openings"]


def test_outer_edge_hints_are_independent_in_each_axis():
    from backend.app.opening_review import outline_pixel_context
    from backend.tests.test_source_evidence import evidence

    original = evidence()
    mask = np.zeros((150, 200), dtype=np.uint8)
    mask[9:12, 19:182] = 1
    mask[128:131, 19:182] = 1
    mask[9:131, 19:22] = 1
    mask[9:131, 179:182] = 1
    assert outline_pixel_context(original, mask, (200, 150)) == {}

    original.outline_px = [[20, 10], [145, 10], [145, 105], [20, 105]]
    report = outline_pixel_context(original, mask, (200, 150))
    assert set(report) == {"horizontal", "vertical"}
    assert report["horizontal"][0]["local_bounds_px"] == [19, 182]
    assert report["vertical"][0]["local_bounds_px"] == [9, 131]


@pytest.mark.parametrize(
    "case, expected",
    [
        ("both_jambs", (1.0, 0.9)),
        ("one_jamb", (1.0, 0.88)),
        ("wall_missing", (1.1, 0.9)),
        ("wrong_class", (1.1, 0.9)),
        ("uncertain", (1.1, 0.9)),
        ("passage", (1.1, 0.9)),
        ("outline_conflict", (1.1, 0.9)),
        ("overlap", (1.1, 0.9)),
        ("far_away", (1.4, 0.9)),
    ],
)
def test_pixel_openings_use_corroborated_ends_without_changing_other_openings(
    case, expected
):
    from backend.app.opening_review import plan_opening_review
    from backend.app.source_evidence import (
        ImageOpening,
        PixelLayoutExtraction,
        alignment_from_evidence,
        pixel_wire,
    )
    from backend.tests.test_source_evidence import evidence

    source = evidence()
    source.dimensions[0].b = [820, 10]
    source.outline_px = [[20, 10], [820, 10], [820, 130], [20, 130]]
    source.walls_px[0].b = [820, 10]
    # The first read traces this opening in the opposite direction to its wall.
    source.openings_px = [
        ImageOpening(
            kind="door",
            a=[210, 10],
            b=[120, 10],
            certainty="uncertain" if case == "uncertain" else "clear",
        )
    ]
    mask = np.zeros((150, 450), dtype=np.uint8)
    mask[5:16, 10:410] = 1
    mask[5:16, 60:105] = 2 if case == "wrong_class" else 3
    if case == "wall_missing":
        mask[5:16, 105:] = 0
    size = (900, 150)
    regions, report, _ = plan_opening_review(source, mask, size)
    if case == "both_jambs":
        assert not regions and report["new_crop_count"] == 0
    alignment = alignment_from_evidence(source, size)
    alignment["local_segmentation"] = {"opening_review": report}
    if case == "outline_conflict":
        alignment["local_segmentation"]["outline_checks"] = {"horizontal": [{}]}
    opening = {
        "wall_id": "w",
        "kind": "passage" if case == "passage" else "door",
        "offset": 140 if case == "far_away" else 110,
        "width": 78 if case == "one_jamb" else 90,
        "height": 2.1,
        "bottom": 0,
    }
    openings = [opening]
    if case == "overlap":
        openings.append({**opening, "kind": "passage", "offset": 15, "width": 90})
    pixels = PixelLayoutExtraction.model_validate(
        {
            "input_check": source.input_check,
            "title": "门洞",
            "confidence": 1,
            "scale_note": "",
            "warnings": [],
            "outline": source.outline_px,
            "rooms": [],
            "walls": [
                {
                    "id": "w",
                    "a": [20, 10],
                    "b": [820, 10],
                    "t": 12,
                    "h": 2.8,
                    "ext": True,
                }
            ],
            "openings": openings,
        }
    )
    result = pixel_wire(pixels, alignment)["openings"]
    assert (result[0]["offset"], result[0]["width"]) == pytest.approx(expected)
    assert [item["kind"] for item in result] == [item["kind"] for item in openings]
    assert pixels.openings[0].offset == opening["offset"]


def test_mixed_disagreements_go_to_manual_review_when_no_local_correction_is_supported():
    from backend.app.opening_review import needs_manual_structure_review

    conflict = {
        "outline_overlap": 0.88,
        "findings": [
            {"code": code, "blocking": True}
            for code in ["opening_mismatch"] * 3
            + ["missing_wall"] * 2
            + ["wall_position"]
        ],
    }
    assert needs_manual_structure_review(conflict, [])
    assert not needs_manual_structure_review(
        conflict, [{"code": "local_opening_disagreement"}]
    )
    assert not needs_manual_structure_review({**conflict, "outline_overlap": 0.96}, [])
    assert not needs_manual_structure_review(
        {**conflict, "findings": conflict["findings"][:-1]}, []
    )


def test_pixel_recognition_defaults_an_unknown_wall_finish_and_checks_geometry():
    from pydantic import ValidationError

    from backend.app.source_evidence import PixelWall

    wall = {"a": [0, 0], "b": [20, 0], "ext": True, "h": 2.8, "id": "w1", "t": 4}
    assert PixelWall.model_validate({**wall, "finish": "tile"}).finish == "default"
    assert PixelWall.model_validate({**wall, "finish": "sage"}).finish == "sage"
    with pytest.raises(ValidationError):
        PixelWall.model_validate({**wall, "t": 0, "finish": "tile"})
