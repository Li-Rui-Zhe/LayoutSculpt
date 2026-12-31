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
from backend.vendor.layoutlens.inference import (
    COREML,
    CPU,
    CUDA,
    DeviceError,
    Predictor,
    image_tensor,
    opening_components,
    predict,
    recover_windows,
    refined_mask,
)
from backend.vendor.layoutlens.inference import main as run_worker


def model_session(provider=CPU):
    session = Mock()
    session.get_providers.return_value = [CPU] if provider == CPU else [provider, CPU]
    session.get_inputs.return_value = [
        SimpleNamespace(type="tensor(float)", shape=[1, 3, 128, 128], name="image")
    ]
    session.get_outputs.return_value = [
        SimpleNamespace(name="logits"),
    ]
    return session


@pytest.fixture
def runtime():
    ort = Mock()
    ort.get_available_providers.return_value = [CPU]
    ort.InferenceSession.return_value = model_session()
    return ort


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


def test_components_include_small_openings_beyond_the_first_forty():
    reference = np.zeros((128, 128), dtype=np.uint8)
    for index in range(40):
        row, col = divmod(index, 8)
        top, left = row * 12, col * 14
        reference[top : top + 4, left : left + 10] = 2 + index % 2
    reference[90:93, 10:19] = 3
    reference[100:103, 20:29] = 2
    assert len(opening_components(reference)) == 42


def test_blend_weights_apply_before_confidence_threshold():
    original = np.zeros((4, 1, 4), dtype=np.float32)
    mirrored = np.zeros_like(original)
    # With three tied alternatives, 80% confidence requires a logit above ln(12).
    original[3, 0, :2] = [3.5, 3.6]
    mirrored[2, 0, 2:] = [8.2, 8.4]
    assert refined_mask(original, mirrored).tolist() == [[0, 3, 0, 2]]


@pytest.mark.parametrize("view", [0, 1])
def test_invalid_logits_rejected_in_either_view(runtime, view):
    session = runtime.InferenceSession.return_value
    views = [np.zeros((1, 4, 128, 128), dtype=np.float32) for _ in range(2)]
    views[view][0, 0, 0, 0] = np.nan
    session.run.side_effect = [[v] for v in views]
    with pytest.raises(ValueError, match="finite segmentation logits"):
        predict(runtime, "model.onnx", Image.new("RGB", (128, 128)))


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
@pytest.mark.parametrize("legacy", [False, True])
def test_window_recovery_is_optional(runtime, window_plan, vertical, legacy):
    pixels, mask = window_plan
    expected = mask.copy()
    expected[90:98, 22:50] = 2
    if vertical:
        pixels, mask, expected = pixels.T, mask.T, expected.T
    image = Image.fromarray(pixels).convert("RGB")
    session = runtime.InferenceSession.return_value
    logits = np.zeros((1, 4, 128, 128), dtype=np.float32)
    logits[0, 2, mask == 2] = 10
    if legacy:
        session.get_outputs.return_value.append(
            SimpleNamespace(name="layoutsculpt_reference_logits")
        )
    session.run.side_effect = [[logits], [logits[:, :, :, ::-1]]] * 2
    predictor = Predictor(runtime, "LayoutLens.onnx")
    tensor = image_tensor(image, *predictor.size)
    assert np.array_equal(predictor.predict_tensor(tensor, recover=False), mask)
    assert np.array_equal(predictor.predict(image), expected)
    assert [call.args[0] for call in session.run.call_args_list] == [["logits"]] * 4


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


def test_refined_worker_reverses_the_mirror_before_combining_views(runtime):
    session = runtime.InferenceSession.return_value
    forward_logits = np.zeros((1, 4, 128, 128), dtype=np.float32)
    mirrored = np.zeros_like(forward_logits)
    mirrored[:, 3, 20:24, 100:112] = 4
    forward_logits[:, 3, 20:24, 16:28] = 3
    session.run.side_effect = [[forward_logits], [mirrored]]
    image = Image.new("RGB", (128, 128), "white")
    image.putpixel((0, 0), (0, 0, 0))
    result = predict(runtime, "LayoutLens.onnx", image)
    assert (result[20:24, 16:28] == 3).all()
    assert not result[:, 100:112].any()
    forward, flipped = session.run.call_args_list
    assert np.array_equal(
        forward.args[1]["image"][:, :, :, ::-1], flipped.args[1]["image"]
    )


def test_worker_explains_missing_files(tmp_path, monkeypatch, capsys):
    monkeypatch.setitem(sys.modules, "onnxruntime", Mock())
    model = tmp_path / "absent.onnx"
    monkeypatch.setattr(
        sys, "argv", ["worker", str(model), str(tmp_path / "plan.png"), "mask.png"]
    )
    with pytest.raises(SystemExit, match="2"):
        run_worker()
    error = capsys.readouterr().err
    assert f"Model not found: {model}" in error
    assert "README.md" in error and "TRAINING.md" in error
    model.touch()
    with pytest.raises(SystemExit, match="2"):
        run_worker()
    assert (
        f"Floor plan image not found: {tmp_path / 'plan.png'}"
        in capsys.readouterr().err
    )


@pytest.mark.parametrize(
    "device_args, available, expected",
    [
        ([], [CPU], CPU),
        ([], [COREML, CPU], COREML),
        (["--device", "auto"], [COREML, CUDA, CPU], CUDA),
        (["--device", "cpu"], [CUDA, CPU], CPU),
        (["--device", "cuda"], [CUDA, CPU], CUDA),
        (["--device", "coreml"], [CUDA, COREML, CPU], COREML),
    ],
)
def test_worker_selects_and_reports_provider(
    runtime, device_args, available, expected, tmp_path, monkeypatch, capsys
):
    source, output = tmp_path / "source.png", tmp_path / "mask.png"
    model = tmp_path / "model.onnx"
    model.touch()
    Image.new("RGB", (128, 128), "white").save(source)
    runtime.get_available_providers.return_value = available
    runtime.preload_dlls.side_effect = lambda: print("Loading CUDA")
    session = model_session(expected)
    runtime.InferenceSession.return_value = session
    logits = np.zeros((1, 4, 128, 128), dtype=np.float32)
    logits[:, 1] = 10
    session.run.return_value = [logits]
    monkeypatch.setitem(sys.modules, "onnxruntime", runtime)
    monkeypatch.setattr(
        sys, "argv", ["worker", str(model), str(source), str(output), *device_args]
    )

    run_worker()

    runtime.InferenceSession.assert_called_once()
    providers = runtime.InferenceSession.call_args.kwargs["providers"]
    if expected == COREML:
        assert providers == [
            (COREML, {"ModelFormat": "MLProgram", "MLComputeUnits": "CPUAndGPU"}),
            CPU,
        ]
    elif expected == CUDA:
        assert providers == [CUDA, CPU]
    else:
        assert providers == [CPU]
    assert runtime.preload_dlls.called == (expected == CUDA)
    session.disable_fallback.assert_called_once()
    assert json.loads(capsys.readouterr().out)["provider"] == expected
    with Image.open(output) as mask:
        assert mask.mode == "P" and np.all(np.asarray(mask) == 1)


@pytest.mark.parametrize("device", ["cuda", "coreml"])
def test_explicit_device_rejects_unavailable_and_silent_cpu_fallback(runtime, device):
    with pytest.raises(DeviceError, match="unavailable"):
        Predictor(runtime, "model.onnx", device)
    runtime.InferenceSession.assert_not_called()
    runtime.get_available_providers.return_value = [CUDA, COREML, CPU]
    with pytest.raises(DeviceError, match="Failed to activate"):
        Predictor(runtime, "model.onnx", device)


def test_auto_skips_unusable_providers(runtime):
    runtime.get_available_providers.return_value = [CUDA, COREML, CPU]
    runtime.InferenceSession.side_effect = [
        RuntimeError("missing driver"),
        model_session(COREML),
    ]
    with pytest.warns(RuntimeWarning, match="missing driver"):
        predictor = Predictor(runtime, "model.onnx")
    assert predictor.provider == COREML


def test_auto_retries_both_views_and_keeps_cpu_for_subsequent_plans(runtime):
    gpu, cpu = model_session(CUDA), model_session()
    runtime.get_available_providers.return_value = [CUDA, CPU]
    runtime.InferenceSession.side_effect = [gpu, cpu]
    logits = np.zeros((1, 4, 128, 128), dtype=np.float32)
    logits[:, 1] = 10
    gpu.run.side_effect = [[logits], RuntimeError("out of memory")]
    cpu.run.side_effect = [[logits]] * 4
    predictor = Predictor(runtime, "model.onnx")
    image = Image.new("RGB", (128, 128))
    with pytest.warns(RuntimeWarning, match="out of memory"):
        first = predictor.predict(image)
    assert predictor.provider == CPU
    assert np.array_equal(first, predictor.predict(image))
    assert cpu.run.call_count == 4
    assert runtime.InferenceSession.call_count == 2


def test_explicit_device_propagates_execution_failure(runtime):
    runtime.get_available_providers.return_value = [CUDA, CPU]
    gpu = model_session(CUDA)
    runtime.InferenceSession.return_value = gpu
    gpu.run.side_effect = RuntimeError("out of memory")
    with pytest.raises(DeviceError, match="out of memory"):
        predict(runtime, "model.onnx", Image.new("RGB", (128, 128)), device="cuda")
    runtime.InferenceSession.assert_called_once()


def test_missing_model_or_runtime_leaves_existing_recognition_usable(
    tmp_path, monkeypatch
):
    model = tmp_path / "custom.onnx"
    monkeypatch.setenv("STUDIO_FLOORPLAN_MODEL", str(model))
    monkeypatch.setenv("STUDIO_FLOORPLAN_PYTHON", str(tmp_path / "missing-python"))
    source = tmp_path / "source.png"
    Image.new("RGB", (128, 128), "white").save(source)
    assert run_floorplan_evidence(tmp_path, source) is None
    model.touch()
    assert run_floorplan_evidence(tmp_path, source) is None


@pytest.mark.parametrize("invalid", [False, True])
def test_invalid_mask_never_uses_old_model(tmp_path, monkeypatch, invalid):
    folder = tmp_path / "floorplan-model"
    folder.mkdir()
    preferred = folder / "LayoutLens.onnx"
    original = folder / "structure.onnx"
    monkeypatch.setattr(
        "backend.app.layoutlens_install.verified", lambda path: path == preferred
    )
    monkeypatch.setattr("backend.app.layoutlens_install._ready", lambda _: True)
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
    result = run_floorplan_evidence(tmp_path, source)
    assert calls == [preferred]
    if invalid:
        assert result is None
    else:
        assert result[1]["model"] == "LayoutLens.onnx"
        assert result[1]["version"] == "v0.2.0"
    monkeypatch.setenv("STUDIO_FLOORPLAN_MODEL", str(original))
    assert run_floorplan_evidence(tmp_path, source) is None
    assert calls == [preferred]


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
        "Local pixels suggest a window",
        "Local pixels suggest a door",
    ]
    assert hints[1]["first_read"] == "No opening detected here"

    original.regions = original.regions[:1]
    regions, report, deferred = plan_opening_review(original, mask, (200, 150))
    assert regions == original.regions
    assert report["new_crop_count"] == 0
    assert report["selected_count"] == 2
    assert deferred == {0}
    assert [hint["first_read"] for hint in cloud_opening_context(report)] == [
        "door",
        "No opening detected here",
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
        original.openings_px = [
            opening.model_copy(update={"kind": kind, "certainty": certainty})
        ]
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
