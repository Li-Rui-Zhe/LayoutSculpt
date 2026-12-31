"""Image-space registration, independent comparisons and precise workflow."""

import asyncio
import json
from dataclasses import replace
from io import BytesIO

import numpy as np
import pytest
from fastapi.testclient import TestClient
from PIL import Image, ImageDraw

from backend.app.automatic_review import (
    combined_review_context,
    covered_by_local_review,
)
from backend.app.codex import CodexClient, CodexError
from backend.app.config import Settings
from backend.app.consistency import source_hash, structure_hash
from backend.app.local_structure_repair import needs_fresh_read
from backend.app.main import create_app
from backend.app.public_errors import diagnostic_language
from backend.app.schemas import Layout
from backend.app.source_evidence import (
    DetailRegion,
    ImageLabel,
    ImageOpening,
    ImageWall,
    PixelLayoutExtraction,
    SourceEvidence,
    alignment_from_evidence,
    compare_source,
    detail_views,
    image_wall_findings,
    opening_findings,
    pixel_wire,
    refine_estimated_scale,
    validate_evidence,
)
from backend.app.wall_evidence import combine_wall_observations, wall_findings
from backend.tests.test_progressive_generation import upload, wait_for
from backend.tests.test_workflow import (
    FakeCodex,
    app_for,
    fake_builder,
    layout_data,
    wait_job,
)


def evidence():
    return SourceEvidence.model_validate({
        "input_check": {"status": "usable", "reason": "none", "evidence": "建筑外边界和墙线可辨认"},
        "outline_px": [[20, 10], [180, 10], [180, 130], [20, 130]],
        "walls_px": [{"a": a, "b": b} for a, b in [([20, 10], [180, 10]), ([180, 10], [180, 130]), ([180, 130], [20, 130]), ([20, 130], [20, 10])]],
        "labels": [{"name": "客厅", "kind": "living", "point": [100, 70], "certainty": "clear"}],
        "dimensions": [{"a": [20, 10], "b": [180, 10], "meters": 8, "evidence": "上方尺寸跨度八米"}],
        "regions": [], "warnings": [],
    })


def test_broad_disagreement_skips_local_repair_only_when_both_signals_are_present():
    findings = [{"code": "opening_mismatch", "blocking": True}] * 6
    assert needs_fresh_read({"outline_overlap": .81, "findings": findings})
    assert not needs_fresh_read({"outline_overlap": .91, "findings": findings})
    assert not needs_fresh_read({"outline_overlap": .81, "findings": findings[:4]})


def test_registration_uses_one_scale_and_missing_dimensions_require_confirmation():
    source = evidence()
    alignment = alignment_from_evidence(source, (200, 150))
    assert alignment["origin_px"] == [20, 10]
    assert alignment["meters_per_pixel"] == pytest.approx(0.05)
    result = compare_source(layout_data(), source, alignment)
    assert result["outline_overlap"] == 1
    assert not result["findings"]
    source.dimensions = []
    estimated = alignment_from_evidence(source, (200, 150))
    assert estimated["scale_uncertain"]
    assert "10 米估算" in estimated["warnings"][0]
    assert any(f["code"] == "scale_uncertain" for f in compare_source(layout_data(), source, estimated)["findings"])


def test_scale_refinement_removes_only_the_structured_estimate_after_a_language_change():
    from backend.app.source_evidence import DimensionEvidence, audit_calibration

    source = evidence()
    audit = source.model_copy(deep=True)
    audit.dimensions.append(DimensionEvidence(a=[20, 10], b=[20, 130], meters=6, evidence="6 m marked"))
    source.dimensions = []
    token = diagnostic_language.set("en")
    try:
        alignment = alignment_from_evidence(source, (200, 150))
        estimate = alignment["warnings"][0]
        assert estimate.code == "scale_long_edge"
        assert "10 m" in estimate
        alignment["warnings"].append(str(estimate))
    finally:
        diagnostic_language.reset(token)
    refined = audit_calibration(alignment, audit)
    assert not refined["scale_uncertain"]
    assert refined["warnings"].count(estimate) == 1
    assert all(getattr(note, "code", None) != "scale_long_edge" for note in refined["warnings"])


def test_comparison_catches_filled_concavity_extra_bedroom_and_missing_kitchen():
    source = evidence()
    alignment = alignment_from_evidence(source, (200, 150))
    source.outline_px = [[20, 10], [100, 10], [100, 70], [180, 70], [180, 130], [20, 130]]
    source.labels = [ImageLabel.model_validate(value) for value in [
        {"name": "卧室", "kind": "bedroom", "point": [50, 90], "certainty": "clear"},
        {"name": "厨房", "kind": "kitchen", "point": [70, 60], "certainty": "clear"},
    ]]
    findings = compare_source(layout_data(), source, alignment)["findings"]
    assert {f["code"] for f in findings} >= {"outline_mismatch", "bedroom_count", "room_position"}
    assert any("厨房" in f["message"] for f in findings)


def test_image_bounds_and_local_crop_mapping_are_checked_without_redrawing(tmp_path):
    source = evidence()
    source.regions = [DetailRegion(box=[30, 20, 90, 80], reason="门窗密集需要细读")]
    validate_evidence(source, (200, 150))
    image = Image.new("RGB", (200, 150), "white")
    image.putpixel((30, 20), (1, 2, 3))
    path = tmp_path / "source.png"
    image.save(path)
    before = path.read_bytes()
    paths, views = detail_views(path, tmp_path, source)
    left, top, right, bottom = views[0]["box"]
    with Image.open(paths[0]) as crop:
        assert crop.size == (right - left, bottom - top)
        assert crop.getpixel((30 - left, 20 - top)) == (1, 2, 3)
    assert path.read_bytes() == before
    source.outline_px[0] = [201, 10]
    with pytest.raises(ValueError, match="超出图片"):
        validate_evidence(source, (200, 150))


def test_faint_detail_crop_enhances_tones_without_moving_evidence(tmp_path):
    source = evidence()
    region = [30, 20, 90, 80]
    source.regions = [DetailRegion(box=region, reason="浅色墙线需要核对")]
    image = Image.new("L", (200, 150), 248)
    ImageDraw.Draw(image).line((35, 48, 82, 48), fill=203, width=6)
    path = tmp_path / "source.png"
    image.save(path)
    raw, raw_views = detail_views(path, tmp_path, source, prefix="independent-audit")
    crops, views = detail_views(path, tmp_path, source, contrast_regions=[region])
    assert views[0]["box"] == raw_views[0]["box"]
    assert views[0]["reason"] == raw_views[0]["reason"] == source.regions[0].reason
    assert views[0]["contrast_enhanced"] and not raw_views[0]["contrast_enhanced"]
    left, top, *_ = views[0]["box"]
    with Image.open(raw[0]) as original, Image.open(crops[0]) as enhanced:
        assert original.size == enhanced.size
        assert original.getpixel((50 - left, 48 - top)) == 203
        assert enhanced.getpixel((50 - left, 48 - top)) == 0
    with Image.open(path) as saved:
        assert saved.getpixel((50, 48)) == 203


def test_missing_partition_is_located_without_confusing_open_spans_or_furniture(tmp_path):
    source = evidence()
    alignment = alignment_from_evidence(source, (200, 150))
    original = layout_data()
    divider = ImageWall(a=[20, 70], b=[80, 70])
    source.walls_px.append(divider)
    missing, = compare_source(original, source, alignment)["findings"]
    assert missing["code"] == "missing_wall" and missing["blocking"]
    assert missing["box"][0] <= 50 <= missing["box"][2]
    assert missing["box"][1] <= 70 <= missing["box"][3]

    path = tmp_path / "original.png"
    image = Image.new("RGB", (200, 150), "white")
    image.save(path)
    assert not wall_findings(original, source, alignment, source=path)
    draw = ImageDraw.Draw(image)
    draw.rectangle((20, 70, 80, 85), outline="black", width=1)
    image.save(path)
    thin, = wall_findings(original, source, alignment, source=path)
    assert thin["support"] == "weak" and not thin["blocking"]
    draw.line([tuple(divider.a), tuple(divider.b)], fill="black", width=4)
    image.save(path)
    strong, = wall_findings(original, source, alignment, source=path)
    assert strong["blocking"] and strong["support"] == "clear"
    draw.line([tuple(divider.a), tuple(divider.b)], fill="black", width=13)
    image.save(path)
    assert wall_findings(original, source, alignment, source=path)[0]["support"] == "clear"
    for kind in ("door", "window", "passage"):
        source.openings_px = [ImageOpening(kind=kind, a=divider.b, b=divider.a, certainty="clear")]
        assert not wall_findings(original, source, alignment, source=path)


def test_slanted_wall_split_across_reversed_segments_is_covered():
    source = evidence()
    alignment = alignment_from_evidence(source, (200, 150))
    source.walls_px.append(ImageWall(a=[20, 10], b=[140, 100]))
    layout = layout_data()
    for start, end in [((3, 2.25), (0, 0)), ((6, 4.5), (3, 2.25))]:
        layout["walls"].append({"start": dict(zip(("x", "y"), start)), "end": dict(zip(("x", "y"), end))})
    assert not wall_findings(layout, source, alignment)
    layout["walls"].pop()
    gap, = wall_findings(layout, source, alignment)
    assert gap["code"] == "missing_wall"
    assert gap["span_px"][0][0] >= 80


def test_opening_comparison_uses_span_kind_and_unique_matches():
    source = evidence()
    alignment = alignment_from_evidence(source, (200, 150))
    layout = layout_data()
    door = ImageOpening(kind="door", a=[59, 11], b=[40, 12], certainty="clear")
    source.openings_px = [door]
    assert opening_findings(layout, source, alignment) == []
    # Both the wall and the observation can be drawn in either direction.
    wall = layout["walls"][0]
    wall["start"], wall["end"] = wall["end"], wall["start"]
    layout["openings"][0]["offset"] = 8 - 1.9
    assert opening_findings(layout, source, alignment) == []
    for observation in [
        door.model_copy(update={"kind": "window"}),
        door.model_copy(update={"a": [78, 10], "b": [96, 10]}),
        door.model_copy(update={"a": [38, 10], "b": [82, 10]}),
    ]:
        source.openings_px = [observation]
        finding, = opening_findings(layout, source, alignment)
        assert finding["blocking"] and finding["code"] == "opening_mismatch"
        left, top, right, bottom = finding["box"]
        assert left <= observation.a[0] <= right and top <= observation.a[1] <= bottom
    source.openings_px = [door, door.model_copy(update={"a": [58, 10], "b": [40, 10]})]
    assert not opening_findings(layout, source, alignment)
    source.openings_px[1] = door.model_copy(update={"a": [62, 11], "b": [43, 12]})
    assert len(opening_findings(layout, source, alignment)) == 1
    layout["openings"] = []
    source.openings_px = [door.model_copy(update={"certainty": "uncertain"})]
    assert not opening_findings(layout, source, alignment)
    source.openings_px = [door.model_copy(update={"a": [201, 10]})]
    with pytest.raises(ValueError, match="超出图片"):
        validate_evidence(source, (200, 150))


@pytest.mark.parametrize("wall_a, wall_b, offset, hinge, tip, expected", [
    ([30, 30], [30, 110], 10, [30, 60], [50, 60], ("end", "right")),
    ([30, 110], [30, 30], 50, [30, 60], [50, 60], ("start", "right")),
    ([30, 30], [78, 94], 10, [36, 38], [20, 50], ("start", "right")),
    ([30, 30], [78, 94], 10, [36, 38], [52, 26], ("start", "left")),
    ([30, 30], [30, 110], 10, [30, 60], [30, 58], ("start", "left")),
])
def test_pixel_door_pose_follows_visible_leaf(wall_a, wall_b, offset, hinge, tip, expected):
    source = evidence()
    pixels = PixelLayoutExtraction.model_validate({
        "input_check": source.input_check, "title": "开门方向", "confidence": 1, "scale_note": "",
        "warnings": [], "outline": source.outline_px, "rooms": [],
        "walls": [{"id": "wall", "a": wall_a, "b": wall_b, "t": 3, "h": 2.7, "ext": False}],
        "openings": [{"wall_id": "wall", "kind": "door", "offset": offset, "width": 20, "height": 2.1,
                      "bottom": 0, "leaf_px": {"hinge": hinge, "tip": tip}}],
    })
    door, = pixel_wire(pixels, alignment_from_evidence(source, (200, 150)))["openings"]
    assert (door["hinge"], door["swing"]) == expected
    assert "leaf_px" not in door


def is_source_audit(request):
    return request["schema"]["title"] == "SourceEvidence" and '"image_views":' in request["prompt"]


class PreciseReader(FakeCodex):
    wrong_audit = False
    audit_window = False
    rejected = False
    invalid_pixels = False

    async def generate(self, **kwargs):
        result = await super().generate(**kwargs)
        if kwargs["schema"]["title"] == "SourceEvidence":
            data = json.loads(result)
            audit = is_source_audit(kwargs)
            assert "请凭空增加一个房间" not in kwargs["prompt"]
            if self.rejected:
                data.update(input_check={"status": "rejected", "reason": "not_floorplan", "evidence": "图片只有人物没有墙体"}, outline_px=[], walls_px=[], labels=[], dimensions=[], regions=[])
            elif audit and self.wrong_audit:
                data["labels"][0].update(name="原图卧室", kind="bedroom")
            elif audit and self.audit_window:
                data["openings_px"][0]["kind"] = "window"
            elif not audit:
                data["regions"] = [{"box": [10, 10, 70, 60], "reason": "此区域门窗需要细读"}]
            return json.dumps(data)
        if kwargs["schema"]["title"] == "PixelLayoutExtraction":
            assert len(kwargs["reference_images"]) == 1
            assert "image_views" in kwargs["prompt"]
            if self.invalid_pixels:
                data = json.loads(result)
                data["walls"][0]["b"][0] += 0.6
                return json.dumps(data)
        return result


def test_precise_workflow_independent_read_and_user_confirmation(tmp_path):
    ai = PreciseReader()
    with TestClient(app_for(tmp_path, ai)) as client:
        job_id = upload(client, recognition_mode="precise", review_mode="manual", notes="请凭空增加一个房间")
        job = wait_for(client, job_id, lambda j: j["status"] in {"awaiting_review", "failed"})
        assert job["status"] == "awaiting_review", job
        # 首读完成后，像素定位和独立审图并行，二者的启动顺序由调度器决定。
        first, *parallel = ai.calls
        assert first["schema"]["title"] == "SourceEvidence"
        assert not is_source_audit(first)
        assert sorted(call["schema"]["title"] for call in parallel) == ["PixelLayoutExtraction", "SourceEvidence"]
        audit = next(call for call in parallel if call["schema"]["title"] == "SourceEvidence")
        assert is_source_audit(audit)
        alignment = client.get(job["result"]["source_alignment_url"]).json()
        assert alignment["independent_review"]
        assert not alignment["findings"]
        assert alignment["views"][0]["image_index"] == 2
        assert job["result"]["ai_review"]["method"] == "independent_source_comparison"
        expected = {
            "error_code": "source_low_resolution",
            "error_params": {"width": 120, "height": 90},
            "source": "layout",
            "message": job["result"]["warnings"][0],
        }
        assert job["result"]["warnings_entries"][0] == expected
        delivered = wait_job(client, job_id)
        assert delivered["status"] == "succeeded"
        assert delivered["result"]["warnings_entries"][0] == expected
        assert len(ai.calls) == 4
        for path in ("rebuild", "rebuild?replan=true"):
            revision = client.post(f"/api/jobs/{job_id}/{path}")
            assert revision.status_code == 201
            rebuilt = wait_job(client, revision.json()["id"])
            assert rebuilt["status"] == "succeeded"
            assert rebuilt["result"]["warnings_entries"][0] == expected
        data = client.get(delivered["result"]["layout_url"]).json()
        layout = {key: data[key] for key in Layout.model_fields if key in data}
        layout["warnings"] = ["请保留我的原始说明"]
        edited = client.post(f"/api/jobs/{job_id}/edit", json={
            "name": "Manual edit", "layout": layout,
            "furniture": {"items": data["furniture"], "notes": data["furniture_notes"]},
        })
        assert edited.status_code == 201
        result = wait_job(client, edited.json()["id"])["result"]
        assert result["warnings"][0] == layout["warnings"][0]
        assert result["warnings_entries"][0] == {"message": layout["warnings"][0], "source": "layout"}


def test_independent_disagreement_delivers_estimate_without_confirmation(tmp_path):
    ai = PreciseReader()
    ai.wrong_audit = True
    with TestClient(app_for(tmp_path, ai)) as client:
        job_id = upload(client, recognition_mode="precise")
        job = wait_for(client, job_id, lambda j: j["status"] in {"awaiting_review", "failed", "succeeded"})
        assert job["status"] == "succeeded", job
        assert job["result"]["ai_review"]["status"] == "estimated"
        entries = job["result"]["warnings_entries"]
        assert entries[0]["error_code"] == "source_low_resolution"
        assert any(entry.get("error_code") == "source_bedroom_count" for entry in entries)
        assert any("卧室" in note for note in job["result"]["warnings"])
        assert job["result"]["consistency"]["confirmation"] is None
        assert len(ai.calls) == 5


@pytest.mark.parametrize("failure", ["timeout", "unauthorized"])
def test_audit_deadline_and_auth_failure_do_not_start_a_second_review(tmp_path, failure):
    class Interrupted(PreciseReader):
        audits = 0

        async def generate(self, **kwargs):
            if is_source_audit(kwargs):
                self.audits += 1
                if failure == "timeout":
                    await asyncio.sleep(5)
                raise CodexError("HTTP 401")
            return await super().generate(**kwargs)

    ai = Interrupted()
    settings = replace(Settings(), data_dir=tmp_path, review_timeout=0.3)
    with TestClient(create_app(settings, client=ai, model_builder=fake_builder)) as client:
        job = wait_job(client, upload(client, recognition_mode="precise"))
        assert ai.audits == 1
        if failure == "unauthorized":
            assert job["status"] == "failed"
            assert job["result"]["failure"]["code"] == "authentication"
            return
        assert job["status"] == "succeeded", job
        assert job["result"]["ai_review"]["status"] == "incomplete"
        assert client.get(job["result"]["model_url"]).status_code == 200


@pytest.mark.parametrize("recovers", [True, False])
def test_default_upload_retries_only_interrupted_audit(tmp_path, recovers):
    class LimitedAudit(PreciseReader):
        audits = 0

        async def generate(self, **kwargs):
            if is_source_audit(kwargs):
                self.audits += 1
                if self.audits < 3 or not recovers:
                    raise CodexError("HTTP 429 rate limit")
            return await super().generate(**kwargs)

    from backend.tests.test_workflow import image_bytes
    ai = LimitedAudit()
    with TestClient(app_for(tmp_path, ai)) as client:
        created = client.post("/api/jobs", files={"file": ("plan.png", image_bytes(), "image/png")},
                              data={"recognition_mode": "precise"})
        assert created.status_code == 201, created.text
        assert created.json()["options"]["review_mode"] == "preview"
        job = wait_for(client, created.json()["id"],
                       lambda j: j["status"] in {"awaiting_review", "succeeded", "failed"}, timeout=30)
        assert job["status"] == "succeeded", job
        assert not job["result"]["consistency"]["source_reviewed"]
        assert job["result"]["ai_review"]["status"] == ("completed" if recovers else "incomplete")
        assert ai.audits == (3 if recovers else 4)
        assert sum(c["schema"]["title"] == "PixelLayoutExtraction" for c in ai.calls) == 1
        assert sum(c["schema"]["title"] == "SourceEvidence" and not is_source_audit(c) for c in ai.calls) == 1
        assert not any(c["schema"]["title"] == "LayoutReviewPatch" for c in ai.calls)
        assert client.get(job["result"]["model_url"]).status_code == 200


def test_local_review_only_covers_exact_issues_on_the_same_revision():
    layout = layout_data()
    target = {"code": "opening_mismatch", "blocking": True, "box": [2, 3, 9, 15], "expected_kind": "door"}
    repair = {"attempted": True, "targets": [target], "revision": structure_hash(layout)}
    alignment = {"local_repair": repair, "findings": [target]}
    state = {"layout": layout, "source_alignment": alignment}
    assert covered_by_local_review(state)
    assert not covered_by_local_review({**state, "recognition_review": {"can_continue": True}})
    for other in [{"expected_kind": "passage"}, {"box": [30, 12, 50, 20]}, {"code": "weak_image_wall"}]:
        alignment["findings"] = [target, {**target, **other}]
        assert not covered_by_local_review(state)
    alignment["findings"] = [target]
    layout["openings"] = []
    assert not covered_by_local_review(state)


@pytest.mark.parametrize("unrelated", [False, True])
def test_precise_local_repair_applies_audited_window_and_preserves_other_geometry(tmp_path, unrelated):
    class LocalReader(PreciseReader):
        reads = 0

        async def generate(self, **kwargs):
            data = json.loads(await super().generate(**kwargs))
            title = kwargs["schema"]["title"]
            if is_source_audit(kwargs):
                data["openings_px"].append({"kind": "window", "a": [66, 9], "b": [78, 9], "certainty": "clear"})
            if title == "PixelLayoutExtraction":
                self.reads += 1
                if self.reads == 1:
                    data["openings"] = [] # The first read must be retried.
            if title == "LayoutReviewPatch" and '"geometry_checks":' not in kwargs["prompt"]:
                assert [path.name for path in kwargs["reference_images"]] == ["structure-detail-1.png"]
                assert kwargs["model"] == "test-chosen"
                window = {"wall_id": "w0", "kind": "window", "offset": 4.5, "width": 1, "height": 1.4, "bottom": .9}
                data["openings"] = [{"wall_id": "w0", "values": [*layout_data()["openings"], window], "evidence": "局部原图有连续的窗线"}]
                if unrelated:
                    data["openings"].append({"wall_id": "w2", "values": [{**window, "wall_id": "w2"}], "evidence": "疑点外的开口"})
            return json.dumps(data)

    ai = LocalReader()
    with TestClient(app_for(tmp_path, ai)) as client:
        job_id = upload(client, recognition_mode="precise", review_mode="manual", model="test-chosen")
        job = wait_for(client, job_id, lambda item: item["status"] in {"awaiting_review", "failed"})
        assert job["status"] == "awaiting_review", job
        assert ai.reads == 2
        requests = [c for c in ai.calls if c["schema"]["title"] == "LayoutReviewPatch"]
        assert len(requests) == (2 if unrelated else 1)
        if unrelated:
            assert "repair_out_of_scope" in requests[1]["prompt"]
            metrics = job["result"]["pipeline_metrics"]["stages"]
            stage = next(t for t in metrics if t["role"] == "structure_detail")
            assert [v["code"] for v in stage["validation_issues"]] == ["repair_out_of_scope"] * 2
        findings = client.get(job["result"]["source_alignment_url"]).json()
        assert findings["local_repair"]["status"] == ("needs_review" if unrelated else "applied")
        layout = client.get(job["result"]["layout_url"]).json()
        assert [opening["kind"] for opening in layout["openings"]] == (["door"] if unrelated else ["door", "window"])


def test_combined_review_drops_stale_or_incomplete_crops(tmp_path):
    layout = layout_data()
    source = tmp_path / "source.png"
    source.write_bytes(b"original")
    repair = {"status": "combined", "revision": structure_hash(layout), "targets": [], "views": [{}, {}]}
    alignment = {"source_sha256": source_hash(source), "local_repair": repair}
    (tmp_path / "structure-detail-1.png").touch()
    assert combined_review_context(alignment, tmp_path, layout) == ([], {})
    (tmp_path / "structure-detail-2.png").touch()
    assert combined_review_context(alignment, tmp_path, {**layout, "openings": []}) == ([], {})
    source.write_bytes(b"new image")
    assert combined_review_context(alignment, tmp_path, layout) == ([], {})


def review_app(tmp_path, reader, provider):
    if not provider.startswith("deepseek::"):
        return app_for(tmp_path, reader)
    app = app_for(tmp_path, FakeCodex())

    async def catalog(refresh=False):
        item = (await reader.list_models())["items"][1]
        return {"provider": "deepseek", "items": [{**item, "id": provider}], "default_model": provider}

    app.state.ai_client.remote.list_models = catalog
    app.state.ai_client.remote.generate = reader.generate
    return app


@pytest.mark.parametrize("provider", ["test-chosen", "deepseek::deepseek-flash"])
def test_room_and_window_conflicts_share_one_review_with_original_crop(tmp_path, provider):
    class CombinedReader(PreciseReader):
        async def generate(self, **kwargs):
            data = json.loads(await super().generate(**kwargs))
            title = kwargs["schema"]["title"]
            if is_source_audit(kwargs):
                data["labels"][0].update(name="厨房", kind="kitchen")
                data["openings_px"].append({"kind": "window", "a": [66, 9], "b": [78, 9], "certainty": "clear"})
            if title == "LayoutReviewPatch":
                assert "room_position" in kwargs["prompt"] and "opening_mismatch" in kwargs["prompt"]
                assert "image_views" in kwargs["prompt"]
                assert [p.name for p in kwargs["reference_images"]] == ["structure-detail-1.png"]
                window = {"wall_id": "w0", "kind": "window", "offset": 4.5, "width": 1, "height": 1.4, "bottom": .9}
                data["openings"] = [{"wall_id": "w0", "values": [*layout_data()["openings"], window], "evidence": "裁图有连续窗线"}]
            return json.dumps(data)

    ai = CombinedReader()
    with TestClient(review_app(tmp_path, ai, provider)) as client:
        job_id = upload(client, recognition_mode="precise", review_mode="manual", model=provider)
        job = wait_for(client, job_id, lambda item: item["status"] in {"awaiting_review", "failed"})
        assert job["status"] == "awaiting_review", job
        assert sum(c["schema"]["title"] == "LayoutReviewPatch" for c in ai.calls) == 1
        alignment = client.get(job["result"]["source_alignment_url"]).json()
        assert alignment["local_repair"]["status"] == "combined"
        assert [f["code"] for f in alignment["findings"] if f["blocking"]] == ["room_position"]
        assert job["result"]["ai_review"]["status"] == "estimated"
        layout = client.get(job["result"]["layout_url"]).json()
        assert [o["kind"] for o in layout["openings"]] == ["door", "window"]


@pytest.mark.parametrize("repairs_door", [True, False])
def test_precise_read_repairs_a_missing_door_or_keeps_candidate_for_review(tmp_path, repairs_door):
    class MissedDoor(PreciseReader):
        reads = 0

        async def generate(self, **kwargs):
            result = await super().generate(**kwargs)
            if kwargs["schema"]["title"] == "PixelLayoutExtraction":
                self.reads += 1
                if self.reads == 2:
                    assert "Full-image pixel bounds: [" in kwargs["prompt"]
                if self.reads == 1 or not repairs_door:
                    data = json.loads(result)
                    data["openings"] = []
                    return json.dumps(data)
            return result

    ai = MissedDoor()
    with TestClient(app_for(tmp_path, ai)) as client:
        job_id = upload(client, recognition_mode="precise")
        job = wait_for(client, job_id, lambda j: j["status"] in {"succeeded", "awaiting_review", "failed"})
        assert ai.reads == 2
        if repairs_door:
            assert job["status"] == "succeeded", job
            layout = client.get(f"/api/jobs/{job_id}/artifacts/layout.json").json()
            assert [(o["kind"], o["offset"], o["width"]) for o in layout["openings"]] == [
                ("door", pytest.approx(1), pytest.approx(.9))]
        else:
            assert job["status"] == "succeeded", job
            assert job["result"]["ai_review"]["status"] == "estimated"
            assert not job["result"]["consistency"]["source_reviewed"]
            alignment = client.get(job["result"]["source_alignment_url"]).json()
            finding = next(f for f in alignment["findings"] if f["code"] == "opening_mismatch")
            assert finding["box"]
            assert finding["error_code"] == "source_opening_missing"
            assert finding["error_params"]["opening"]["error_code"] == "opening_door"


@pytest.mark.parametrize("adds_unrelated", [False, True])
def test_final_decision_repairs_missing_door_and_rejects_unrelated_change(tmp_path, adds_unrelated):
    class FinalRepair(PreciseReader):
        async def generate(self, **kwargs):
            data = json.loads(await super().generate(**kwargs))
            if kwargs["schema"]["title"] == "PixelLayoutExtraction":
                data["openings"] = []
            if kwargs["schema"]["title"] == "LayoutReviewPatch" and '"geometry_checks":' in kwargs["prompt"]:
                data["openings"] = [{"wall_id": "w0", "values": layout_data()["openings"],
                                     "evidence": "原图该段墙有门扇弧线和门垛"}]
                if adds_unrelated:
                    data["openings"].append({"wall_id": "w2", "values": [
                        {**layout_data()["openings"][0], "wall_id": "w2"}], "evidence": "相对墙面另一个开口"})
            return json.dumps(data)

    with TestClient(app_for(tmp_path, FinalRepair())) as client:
        job_id = upload(client, recognition_mode="precise")
        job = wait_for(client, job_id, lambda j: j["status"] in {"awaiting_review", "succeeded", "failed"})
        assert job["status"] == "succeeded", job
        report = job["result"]["ai_review"]
        assert report["method"] == "automatic_resolution"
        assert report["status"] == ("incomplete" if adds_unrelated else "completed")
        layout = client.get(job["result"]["layout_url"]).json()
        assert [o["wall_id"] for o in layout["openings"]] == ([] if adds_unrelated else ["w0"])
        alignment = client.get(job["result"]["source_alignment_url"]).json()
        assert any(f["blocking"] for f in alignment["findings"]) == adds_unrelated


@pytest.mark.parametrize("reader,repair", [
    ("primary", "fix"), ("audit", "fix"), ("primary_only", "fix"), ("both", "unrelated"),
    ("both", "room_outside"), ("both", "uncertain"), ("both", "offline"),
])
def test_wall_repair_only_reads_disputed_region_and_retains_safe_candidate(tmp_path, reader, repair):
    class WallReader(PreciseReader):
        async def generate(self, **kwargs):
            data = json.loads(await super().generate(**kwargs))
            title = kwargs["schema"]["title"]
            if title == "SourceEvidence":
                audit = is_source_audit(kwargs)
                if reader == "both" or reader == ("audit" if audit else "primary") or (reader == "primary_only" and not audit):
                    data["walls_px"].append({"a": [12, 45], "b": [48, 45]})
            if title == "LayoutReviewPatch" and '"geometry_checks":' not in kwargs["prompt"]:
                assert len(kwargs["reference_images"]) == 1
                crop, = kwargs["reference_images"]
                assert crop.name == "wall-detail-1.png"
                with Image.open(crop) as detail:
                    assert detail.width < 120 and detail.height < 90
                assert "meters_per_pixel" in kwargs["prompt"]
                if repair == "offline":
                    raise ConnectionError("connection lost")
                if repair != "uncertain":
                    values = {"id": "partition", "a": [0, 3], "b": [3, 3], "t": .16, "h": 2.7, "ext": False}
                    data["walls"] = [{"id": "partition", "action": "add", "value": values, "evidence": "原图清晰黑线"}]
                    if repair == "unrelated":
                        data["walls"].append({"id": "extra", "action": "add",
                            "value": {**values, "id": "extra", "a": [5, 3], "b": [7, 3]}, "evidence": "未经证实的墙线"})
                    if repair == "room_outside":
                        data["rooms"] = [{"action": "update", "id": "living", "evidence": "缩小已有的房间",
                            "value": {"id": "living", "kind": "living", "name": "客厅",
                                      "polygon": [[0, 0], [7, 0], [7, 6], [0, 6]]}}]
            return json.dumps(data)

    image = Image.new("RGB", (120, 90), "white")
    draw = ImageDraw.Draw(image)
    draw.rectangle((12, 9, 108, 81), outline="black", width=2)
    draw.line((12, 45, 48, 45), fill="black", width=3)
    buf = BytesIO()
    image.save(buf, format="PNG")
    ai = WallReader()
    with TestClient(app_for(tmp_path, ai)) as client:
        posted = client.post("/api/jobs", files={"file": ("plan.png", buf.getvalue(), "image/png")},
                             data={"recognition_mode": "precise", "review_mode": "preview",
                                   "collaboration": str(reader != "primary_only").lower()})
        assert posted.status_code == 201, posted.text
        job_id = posted.json()["id"]
        job = wait_for(client, job_id, lambda j: j["status"] in {"succeeded", "failed", "awaiting_review"})
        fixed = repair == "fix"
        assert job["status"] == "succeeded", job
        requests = [c for c in ai.calls if c["schema"]["title"] == "LayoutReviewPatch"]
        assert len(requests) == (2 if repair in {"unrelated", "room_outside"} else 1)
        if len(requests) == 2:
            assert "patch failed validation" in requests[-1]["prompt"]
        if not fixed:
            assert job["result"]["ai_review"]["status"] == (
                "estimated" if repair == "uncertain" else "incomplete"
            )
        layout = client.get(job["result"]["layout_url"]).json()
        assert ("partition" in {w["id"] for w in layout["walls"]}) == fixed
        assert all(w["id"] != "extra" for w in layout["walls"])
        findings = client.get(job["result"]["source_alignment_url"]).json()["findings"]
        assert any(f["code"] == "missing_wall" and f["blocking"] for f in findings) != fixed


def test_rejected_source_does_not_invoke_detail_recognition(tmp_path):
    ai = PreciseReader()
    ai.rejected = True
    with TestClient(app_for(tmp_path, ai)) as client:
        job_id = upload(client, recognition_mode="precise")
        job = wait_for(client, job_id, lambda j: j["status"] == "failed")
        assert job["result"]["failure"]["code"] == "input_image_rejected"
        assert len(ai.calls) == 1


@pytest.mark.parametrize("review_mode", ["preview", "manual"])
def test_rejected_independent_source_cannot_be_delivered(tmp_path, review_mode):
    class RejectedAudit(PreciseReader):
        async def generate(self, **kwargs):
            data = json.loads(await super().generate(**kwargs))
            if is_source_audit(kwargs):
                data["input_check"] = {"status": "rejected", "reason": "not_floorplan", "evidence": "图片中没有住宅结构"}
            return json.dumps(data)

    with TestClient(app_for(tmp_path, RejectedAudit())) as client:
        job_id = upload(client, recognition_mode="precise", review_mode=review_mode)
        job = wait_for(client, job_id, lambda j: j["status"] in {"awaiting_review", "failed", "succeeded"})
        assert job["status"] == "failed", job
        assert job["result"]["failure"]["code"] == "input_image_rejected"
        assert client.get(f"/api/jobs/{job_id}/artifacts/model.glb").status_code == 409


def test_unmappable_pixel_coordinates_are_recovered_from_source(tmp_path):
    class Displaced(PreciseReader):
        async def generate(self, **kwargs):
            data = json.loads(await super().generate(**kwargs))
            if kwargs["schema"]["title"] == "PixelLayoutExtraction" and '"candidate":' not in kwargs["prompt"]:
                data["walls"][0]["b"][0] = 300
            return json.dumps(data)

    with TestClient(app_for(tmp_path, Displaced())) as client:
        job_id = upload(client, recognition_mode="precise", collaboration="false")
        job = wait_for(client, job_id, lambda j: j["status"] in {"awaiting_review", "failed", "succeeded"})
        assert job["status"] == "succeeded", job
        roles = [agent["role"] for agent in job["result"]["agents"]]
        assert "geometry_recovery" in roles and "source_audit" not in roles
        assert job["result"]["consistency"]["confirmation"] is None


def test_pixel_geometry_failure_preserves_registration_and_two_attempts(tmp_path):
    ai = PreciseReader()
    ai.invalid_pixels = True
    with TestClient(app_for(tmp_path, ai)) as client:
        job_id = upload(client, recognition_mode="precise", review_mode="manual")
        job = wait_for(client, job_id, lambda j: j["status"] in {"awaiting_review", "failed"})
        assert job["status"] == "awaiting_review", job
        assert job["progress"] == 45
        assert not job["result"].get("recognition_review")
        assert any("厘米" in n for n in job["result"]["warnings"])
        assert client.get(job["result"]["source_alignment_url"]).status_code == 200
        assert len(ai.calls) == 5  # 两次细读、定位、独立审图、最终裁决。


def test_repair_timeout_keeps_first_displayable_pixel_candidate(tmp_path):
    class SlowRepair(PreciseReader):
        pixel_calls = 0

        async def generate(self, **kwargs):
            if kwargs["schema"]["title"] == "PixelLayoutExtraction":
                self.pixel_calls += 1
                if self.pixel_calls > 1:
                    # Expire only the repair call. A shared 500 ms budget also
                    # timed out the first read on loaded machines.
                    async with asyncio.timeout(0):
                        await asyncio.sleep(0)
            return await super().generate(**kwargs)

    ai = SlowRepair()
    ai.invalid_pixels = True
    with TestClient(app_for(tmp_path, ai)) as client:
        job_id = upload(client, recognition_mode="precise")
        job = wait_for(client, job_id, lambda j: j["status"] in {"awaiting_review", "failed", "succeeded"})
        assert job["status"] == "succeeded", job
        assert ai.pixel_calls == 2
        assert any("厘米" in n for n in job["result"]["warnings"])
        assert not job["result"]["consistency"]["source_reviewed"]


def test_unclear_bedroom_labels_do_not_impose_a_false_exact_count():
    source = evidence()
    source.labels = [ImageLabel(name="卧室", kind="bedroom", point=[50, 50], certainty="clear"),
                     ImageLabel(name="疑似卧室", kind="bedroom", point=[100, 90], certainty="uncertain")]
    findings = compare_source(layout_data(), source, alignment_from_evidence(source, (200, 150)))["findings"]
    assert not any(f["code"] == "bedroom_count" for f in findings)


def test_precise_mode_can_automatically_continue_when_comparisons_have_no_findings(tmp_path):
    ai = PreciseReader()
    with TestClient(app_for(tmp_path, ai)) as client:
        job_id = upload(client, recognition_mode="precise")
        job = wait_for(client, job_id, lambda j: j["status"] in {"succeeded", "failed", "awaiting_review"})
        assert job["status"] == "succeeded", job
        assert not job["result"]["consistency"]["source_reviewed"]
        assert len(ai.calls) == 4


def test_source_ink_hints_find_blank_wall_positions_but_skip_openings_and_glass(tmp_path):
    image = Image.new("RGB", (220, 160), "white")
    draw = ImageDraw.Draw(image)
    draw.line([(20, 140), (20, 20), (180, 20)], fill="black", width=5)
    draw.line([(20, 140), (180, 140)], fill="black", width=5)
    source = tmp_path / "ink.png"
    image.save(source)
    layout = layout_data()
    frame = {"origin_px": [20, 20], "meters_per_pixel": 0.05}
    findings = image_wall_findings(source, layout, frame)
    assert [f["wall_id"] for f in findings] == ["w1"]
    assert findings[0]["blocking"]
    layout["openings"].append({"wall_id": "w1", "offset": 0, "width": 6})
    assert not image_wall_findings(source, layout, frame)
    layout["openings"].pop()
    layout["walls"][1]["boundary_type"] = "glazing"
    assert not image_wall_findings(source, layout, frame)


@pytest.mark.parametrize(("stroke", "label", "accepted"), [
    ("wide", 0, True), ("narrow", 0, False), ("narrow", 1, True),
    ("wide", 2, False), ("wide", 3, False),
    ("blank", 1, False), ("single", 1, False), ("parallel", 1, False),
    ("offset", 1, False), ("floor_fill", 1, False), ("partial", 1, False),
    ("opening_only", 1, False), ("both_jambs", 1, True),
])
def test_faint_wall_needs_a_centered_stroke_outside_openings(tmp_path, stroke, label, accepted):
    image = Image.new("L", (220, 160), 255)
    draw = ImageDraw.Draw(image)
    draw.rectangle((6, 6, 213, 153), outline=0, width=3)
    wall = {"id": "w", "start": {"x": .4, "y": .8}, "end": {"x": 1.8, "y": .8}, "thickness": .12}
    frame = {"origin_px": [0, 0], "meters_per_pixel": .01}
    layout = {"walls": [wall], "openings": []}
    width = {"wide": 9, "narrow": 3, "single": 1}.get(stroke)
    if width:
        draw.line((40, 80, 180, 80), fill=205, width=width)
    elif stroke == "parallel":
        for y in (76, 80, 84):
            draw.line((40, y, 180, y), fill=205)
    elif stroke == "offset":
        draw.line((40, 85, 180, 85), fill=205, width=5)
    elif stroke == "floor_fill":
        draw.rectangle((40, 80, 180, 125), fill=205)
    elif stroke == "partial":
        draw.line((40, 80, 134, 80), fill=205, width=8)
    elif stroke in {"both_jambs", "opening_only"}:
        layout["openings"].append({"wall_id": "w", "offset": .4, "width": .6})
        spans = [(40, 80), (140, 180)] if stroke == "both_jambs" else [(80, 140)]
        for start, end in spans:
            draw.line((start, 80, end, 80), fill=205, width=3)
    source = tmp_path / "plan.png"
    image.save(source)
    # Model and source use different horizontal and vertical scales.
    mask = np.zeros((48, 110), dtype=np.uint8) if label else None
    if label:
        mask[23:26, 18:93] = label
        if stroke == "both_jambs":
            mask[23:26, 41:69] = 3
    findings = image_wall_findings(source, layout, frame, mask=mask)
    assert [f["wall_id"] for f in findings if f["blocking"]] == ([] if accepted else ["w"])


def test_deepseek_transmits_whole_image_before_original_resolution_crops(tmp_path):
    from backend.tests.test_ai_connections import VISION, connection_app, enable
    app, _, calls = connection_app(tmp_path)
    paths = []
    for index, size in enumerate([(120, 90), (40, 30)]):
        path = tmp_path / f"input-{index}.png"
        Image.new("RGB", size).save(path)
        paths.append(path)
    with TestClient(app) as client:
        enable(client)
        remote = app.state.ai_client.remote
        asyncio.run(remote.generate(image=paths[0], reference_images=paths[1:], prompt="读取图片", instructions="结构数据", schema={"title": "LayoutExtraction"}, model=VISION))
        payload = json.loads(calls[-1].content)
        parts = payload["messages"][1]["content"]
        assert [part["type"] for part in parts] == ["text", "image_url", "image_url"]
        import base64
        for part, size in zip(parts[1:], [(120, 90), (40, 30)]):
            assert part["image_url"]["detail"] == "original"
            with Image.open(BytesIO(base64.b64decode(part["image_url"]["url"].split(",", 1)[1]))) as image:
                assert image.size == size


def test_explicit_reidentify_does_not_reuse_valid_but_unaccepted_perception_cache(tmp_path):
    ai = PreciseReader()
    ai.wrong_audit = True
    with TestClient(app_for(tmp_path, ai)) as client:
        old_id = upload(client, recognition_mode="precise", review_mode="manual")
        wait_for(client, old_id, lambda j: j["status"] == "awaiting_review")
        before = len(ai.calls)
        response = client.post(f"/api/jobs/{old_id}/retry", json={"reidentify": True})
        assert response.status_code == 201, response.text
        new_id = response.json()["id"]
        new = wait_for(client, new_id, lambda j: j["status"] == "awaiting_review")
        assert new["operation"] == "reidentify"
        assert new["parent_id"] == old_id
        assert len(ai.calls) == before + 4
        assert all(not stage["cache_hit"] for stage in new["result"]["pipeline_metrics"]["stages"])
        assert client.get(f"/api/jobs/{old_id}").json()["status"] == "awaiting_review"


def test_continuing_a_reidentify_job_reuses_its_own_completed_evidence(tmp_path):
    class InterruptedPixels(PreciseReader):
        interrupt = False

        async def generate(self, **kwargs):
            if self.interrupt and kwargs["schema"]["title"] == "PixelLayoutExtraction":
                raise RuntimeError("authentication failed 401")
            return await super().generate(**kwargs)

    ai = InterruptedPixels()
    with TestClient(app_for(tmp_path, ai)) as client:
        old_id = upload(client, recognition_mode="precise", review_mode="manual")
        wait_for(client, old_id, lambda j: j["status"] == "awaiting_review")
        ai.interrupt = True
        response = client.post(f"/api/jobs/{old_id}/retry", json={"reidentify": True})
        new_id = response.json()["id"]
        failed = wait_for(client, new_id, lambda j: j["status"] == "failed")
        before = sum(c["schema"]["title"] == "SourceEvidence" for c in ai.calls)
        ai.interrupt = False
        response = client.post(f"/api/jobs/{new_id}/continue", json={"revision": failed["updated_at"]})
        assert response.status_code == 200, response.text
        recovered = wait_for(client, new_id, lambda j: j["status"] in {"awaiting_review", "failed"})
        assert recovered["status"] == "awaiting_review", recovered
        assert sum(c["schema"]["title"] == "SourceEvidence" for c in ai.calls) == before  # 已完成的独立复核同样复用缓存。
        stages = recovered["result"]["pipeline_metrics"]["stages"]
        assert any(s["role"] == "source_evidence" and s["cache_hit"] for s in stages)


@pytest.mark.asyncio
async def test_local_codex_keeps_original_and_crop_order_in_image_inputs(tmp_path):
    client = CodexClient(Settings())
    captured = []

    async def started():
        pass

    async def request(method, params, timeout=60):
        if method == "config/read":
            return {"config": {}}
        if method == "thread/start":
            return {"thread": {"id": "source-test"}, "model": "chosen"}
        if method == "turn/start":
            captured.extend(params["input"])
            queue = client.threads["source-test"]
            queue.put_nowait({"method": "item/completed", "params": {"threadId": "source-test", "turnId": "turn", "item": {"id": "result", "type": "agentMessage", "text": '{"ok":true}'}}})
            queue.put_nowait({"method": "turn/completed", "params": {"threadId": "source-test", "turn": {"id": "turn", "status": "completed"}}})
            return {"turn": {"id": "turn"}}
        return {}

    client.ensure_started, client.request = started, request
    paths = [tmp_path / name for name in ("source.png", "crop-a.png", "crop-b.png")]
    result = await client.generate(workspace=tmp_path, image=paths[0], reference_images=paths[1:], prompt="只读取原图", instructions="结构数据", schema={}, model="chosen")
    assert json.loads(result) == {"ok": True}
    assert [item["path"] for item in captured if item["type"] == "localImage"] == [str(path) for path in paths]


def test_local_geometry_hints_reach_the_detailed_reader_without_biasing_the_audit(tmp_path, monkeypatch):
    from backend.app import workflow

    monkeypatch.setattr(
        workflow,
        "run_floorplan_evidence",
        lambda *_: (np.zeros((90, 120), dtype=np.uint8), {"provider": "local-test"}),
    )
    monkeypatch.setattr(
        workflow,
        "outline_pixel_context",
        lambda *_: {
            "horizontal": [{"position_px": 20, "local_bounds_px": [4, 90]}],
            "vertical": [{"position_px": 20, "local_bounds_px": [5, 80]}],
        },
    )

    ai = PreciseReader()
    with TestClient(app_for(tmp_path, ai)) as client:
        job_id = upload(client, recognition_mode="precise", review_mode="manual")
        job = wait_for(client, job_id, lambda item: item["status"] in {"awaiting_review", "failed"})
        assert job["status"] == "awaiting_review", job
        alignment = client.get(job["result"]["source_alignment_url"]).json()
        assert alignment["local_segmentation"]["aperture_candidates"] == []
        assert alignment["independent_review"]
        assert alignment["audit_views"] == alignment["views"]
        detailed = next(call for call in ai.calls if call["schema"]["title"] == "PixelLayoutExtraction")
        audit = next(call for call in ai.calls if is_source_audit(call))
        assert "local_aperture_candidates" in detailed["prompt"]
        assert "local_aperture_candidates" not in audit["prompt"]
        assert "local_outline_checks" not in audit["prompt"]
        assert len(detailed["reference_images"]) <= 3
        assert audit["reference_images"][0].name.startswith("independent-audit")


def test_estimated_scale_uses_consistent_distinct_doors_only_without_dimensions():
    source = evidence()
    from backend.app.source_evidence import ImageOpening
    doors = [ImageOpening(kind="door", a=[x, 10], b=[x + 9, 10], certainty="clear")
             for x in (25, 65, 120)]
    source.openings_px = doors
    assert alignment_from_evidence(source, (200, 150))["meters_per_pixel"] == pytest.approx(.05)
    source.dimensions = []
    scale = alignment_from_evidence(source, (200, 150))
    assert scale["meters_per_pixel"] * 9 == pytest.approx(.85)
    assert scale["scale_uncertain"] and scale["scale_basis"]["anchor_count"] == 0
    for insufficient in ([doors[0]] * 3, [o.model_copy(update={"certainty": "uncertain"}) for o in doors]):
        source.openings_px = insufficient
        assert alignment_from_evidence(source, (200, 150))["scale_basis"]["method"] == "estimated_long_edge_10m"


def test_detail_doors_only_correct_an_undersized_unlabelled_plan():
    source = evidence()
    measured = alignment_from_evidence(source, (200, 150))
    source.dimensions = []
    estimated = alignment_from_evidence(source, (200, 150))
    pixels = PixelLayoutExtraction.model_validate({
        "input_check": source.input_check, "title": "多卧室", "confidence": 1, "scale_note": "",
        "warnings": [], "outline": source.outline_px,
        "rooms": [{"id": str(x), "name": "卧室", "kind": "bedroom",
                   "polygon": [[x, 10], [x+26, 10], [x+26, 40], [x, 40]]} for x in (20, 50)],
        "walls": [{"id": "w", "a": [20, 40], "b": [180, 40], "t": 3, "h": 2.7, "ext": False}],
        "openings": [{"wall_id": "w", "kind": "door", "offset": x-20, "width": 9,
                      "height": 2.1, "bottom": 0, "leaf_px": {"hinge": [x, 40], "tip": [x, 31]}}
                     for x in (25, 55, 85, 115)],
    })
    assert refine_estimated_scale(pixels, measured) is measured
    updated = refine_estimated_scale(pixels, estimated)
    assert updated["meters_per_pixel"] * 9 == pytest.approx(.85)
    assert updated["scale_uncertain"] and updated["scale_basis"]["door_count"] == 4
    assert all("10 米估算" not in warning for warning in updated["warnings"])
    pixels.openings[-1].door_style = "double"
    assert refine_estimated_scale(pixels, estimated) is estimated
    pixels.openings[-1] = pixels.openings[0]
    assert refine_estimated_scale(pixels, estimated) is estimated


def test_narrow_bedrooms_need_four_matching_leaves_and_allow_thick_wall_faces():
    source = evidence()
    source.dimensions = []
    source.outline_px = [[10, 10], [190, 10], [190, 130], [10, 130]]
    estimated = alignment_from_evidence(source, (200, 150))
    pixels = PixelLayoutExtraction.model_validate({
        "input_check": source.input_check, "title": "狭长卧室", "confidence": 1, "scale_note": "",
        "warnings": [], "outline": source.outline_px,
        "rooms": [{"id": str(x), "name": "卧室", "kind": "bedroom",
                   "polygon": [[x, 10], [x+48, 10], [x+48, 40], [x, 40]]} for x in (20, 80)],
        "walls": [{"id": "w", "a": [20, 40], "b": [180, 40], "t": 6, "h": 2.7, "ext": False}],
        "openings": [{"wall_id": "w", "kind": "door", "offset": x-20, "width": 8,
                      "height": 2.1, "bottom": 0, "leaf_px": {"hinge": [x, 37], "tip": [x, 29]}}
                     for x in (25, 55, 85, 115)],
    })
    updated = refine_estimated_scale(pixels, estimated)
    assert updated["meters_per_pixel"] * 8 == pytest.approx(.85)
    pixels.openings[0].leaf_px.tip = [25, 27]
    assert refine_estimated_scale(pixels, estimated) is estimated
    pixels.openings[0].leaf_px.tip = [25, 29]
    pixels.walls[0].t = 3
    assert refine_estimated_scale(pixels, estimated) is estimated


def test_wall_face_tolerance_preserves_real_gaps_and_distinct_partitions():
    source = evidence()
    alignment = alignment_from_evidence(source, (200, 150))
    layout = layout_data()
    source.walls_px.append(ImageWall(a=[20, 73], b=[180, 73]))
    divider = {"start": {"x": 0, "y": 3}, "end": {"x": 8, "y": 3}, "thickness": .2}
    layout["walls"].append(divider)
    assert not wall_findings(layout, source, alignment)
    divider["end"]["x"] = 4
    gap, = wall_findings(layout, source, alignment)
    assert gap["blocking"] and gap["span_px"][0][0] >= 100
    layout["walls"].pop()
    assert wall_findings(layout, source, alignment)[0]["blocking"]


def test_split_reads_of_same_wall_keep_one_full_span():
    def finding(start, end):
        return {"code": "missing_wall", "span_px": [[start, 30], [end, 30]], "blocking": True}

    long = finding(10, 150)
    parts = [finding(10, 45), finding(100, 80)]
    assert combine_wall_observations([long], parts) == [long]
    assert combine_wall_observations(parts, [long]) == [long]


def test_disputed_door_projection_reports_unclamped_overrun():
    source = evidence()
    alignment = alignment_from_evidence(source, (200, 150))
    source.openings_px = [ImageOpening(kind="door", a=[184, 10], b=[160, 10], certainty="clear")]
    issue, = opening_findings(layout_data(), source, alignment)
    assert issue["wall_projection"] == {
        "wall_id": "w0", "wall_length_m": 8, "observed_offsets_m": [7, 8.2], "out_of_bounds": True
    }


@pytest.mark.parametrize("provider", ["test-chosen", "deepseek::deepseek-flash"])
def test_preview_during_combined_review_then_targeted_retry(tmp_path, provider):
    class Reviewer(PreciseReader):
        released = False
        finish = False
        attempts = 0

        async def generate(self, **kwargs):
            result = json.loads(await super().generate(**kwargs))
            title = kwargs["schema"]["title"]
            if title == "Furnishing":
                while not self.finish:
                    await asyncio.sleep(.01)
            if is_source_audit(kwargs):
                result["labels"][0].update(name="厨房", kind="kitchen")
                result["openings_px"].append({"kind": "window", "a": [66, 9], "b": [78, 9], "certainty": "clear"})
            if title == "LayoutReviewPatch":
                self.attempts += 1
                assert kwargs["model"] == provider
                assert "wall_projection" in kwargs["prompt"] and kwargs["reference_images"]
                while not self.released:
                    await asyncio.sleep(.01)
                if self.attempts == 2:
                    assert "offset" in kwargs["prompt"] and "layout.walls[0]: 8.0 m" in kwargs["prompt"]
                window = {"wall_id": "w0", "kind": "window", "offset": 7.9 if self.attempts == 1 else 4.5,
                          "width": 1, "height": 1.4, "bottom": .9}
                result["openings"] = [{"wall_id": "w0", "values": [*layout_data()["openings"], window],
                                       "evidence": "局部图上有窗线"}]
            return json.dumps(result)

    reviewer = Reviewer()
    with TestClient(review_app(tmp_path, reviewer, provider)) as client:
        job_id = upload(client, model=provider, recognition_mode="precise")
        try:
            job = wait_for(client, job_id, lambda j: j["status"] == "failed" or (j.get("result") or {}).get("preview"))
            assert job["status"] == "running" and reviewer.attempts == 1
            preview = job["result"]["preview"]
            assert preview["under_review"] and not preview["source_reviewed"]
            assert client.get(preview["model_url"]).content.startswith(b"glTF")
            assert len(client.get(preview["layout_url"]).json()["openings"]) == 1
        finally:
            reviewer.released = True
        try:
            updated = wait_for(client, job_id, lambda j: j["status"] == "failed" or
                               (j.get("result") or {}).get("preview", {}).get("under_review") is False)
            revised = updated["result"]["preview"]
            assert revised["structure_hash"] != preview["structure_hash"]
            assert client.get(preview["layout_url"]).status_code == 409
            assert len(client.get(revised["layout_url"]).json()["openings"]) == 2
        finally:
            reviewer.finish = True
        final = wait_job(client, job_id)
        assert final["status"] == "succeeded" and reviewer.attempts == 2
        assert len(client.get(final["result"]["layout_url"]).json()["openings"]) == 2
        stages = final["result"]["pipeline_metrics"]["stages"]
        stage, = [s for s in stages if s["role"] == "automatic_review"]
        assert stage["status"] == "validated"
        assert stage["validation_issues"][0]["code"] == "opening_out_of_bounds"
        assert not any(s["role"] == "structure_detail" for s in stages)


def test_failed_schema_repair_records_safe_paths_only(tmp_path):
    class BadPatch(FakeCodex):
        async def generate(self, **kwargs):
            data = json.loads(await super().generate(**kwargs))
            if kwargs["schema"]["title"] == "LayoutReviewPatch":
                data["checks"] = ["private-value"]
                data["private-field"] = "untrusted"
            return json.dumps(data)

    with TestClient(app_for(tmp_path, BadPatch())) as client:
        job = wait_job(client, upload(client))
        assert job["status"] == "succeeded"
        stages = job["result"]["pipeline_metrics"]["stages"]
        review, = [s for s in stages if s["role"] == "review"]
        assert review["attempts"] == 2 and review["status"] == "failed"
        assert "private-" not in json.dumps(review)
        assert all(i["fields"] == ["checks"] and i["code"] == "schema_invalid"
                   for i in review["validation_issues"])
        events = client.get(f"/api/jobs/{job['id']}/timeline").json()["items"]
        retries = [event for event in events if event.get("params", {}).get("hint") == "schema_invalid"]
        assert [event["code"] for event in retries] == ["events.reviewCorrecting", "events.reviewKept"]
        assert all("private-" not in str(event) for event in retries)
        assert job["result"]["ai_review"]["code"] == "events.reviewIncomplete"


def test_insufficient_evidence_does_not_spend_a_second_request(tmp_path):
    class NoImprovement(PreciseReader):
        async def generate(self, **kwargs):
            data = json.loads(await super().generate(**kwargs))
            if is_source_audit(kwargs):
                data["openings_px"].append({"kind": "window", "a": [66, 9], "b": [78, 9], "certainty": "clear"})
            if kwargs["schema"]["title"] == "LayoutReviewPatch":
                data["scale_note"] = "无法确认开口，仅补充比例说明"
            return json.dumps(data)

    with TestClient(app_for(tmp_path, NoImprovement())) as client:
        job = wait_job(client, upload(client, recognition_mode="precise"))
        assert job["status"] == "succeeded"
        stages = job["result"]["pipeline_metrics"]["stages"]
        stage, = [s for s in stages if s["role"] in {"structure_detail", "automatic_review"}]
        assert stage["attempts"] == 1
        assert stage["validation_issues"][0]["code"] == "no_improvement"


def test_audit_calibrates_missing_scale_without_moving_origin_or_counting_duplicates():
    from backend.app.source_evidence import DimensionEvidence, audit_calibration
    source = evidence()
    audit = source.model_copy(deep=True)
    source.dimensions = []
    initial = alignment_from_evidence(source, (200, 150))
    audit.outline_px[0][0] = 15
    audit.dimensions.append(audit.dimensions[0].model_copy(update={"a": [180, 10], "b": [20, 10]}))
    assert audit_calibration(initial, audit) is initial
    audit.dimensions.append(DimensionEvidence(a=[20, 10], b=[20, 130], meters=6, evidence="左侧六米标注"))
    refined = audit_calibration(initial, audit)
    assert refined["meters_per_pixel"] == pytest.approx(.05)
    assert refined["origin_px"] == initial["origin_px"]
    assert refined["scale_basis"]["anchor_count"] == 2
    assert not refined["scale_uncertain"]
    assert not any("10 米" in message for message in refined["warnings"])
    audit.dimensions[-1].meters = 10
    assert audit_calibration(initial, audit) is initial


def test_local_diagonal_loss_or_filled_notch_survives_high_global_agreement():
    from shapely.geometry import Polygon, box

    from backend.app.local_structure_repair import outline_differences
    full = box(0, 0, 400, 300)
    angled = Polygon([(0, 0), (335, 0), (400, 55), (400, 300), (0, 300)])
    for a, b in [(full, angled), (angled, full)]:
        assert a.intersection(b).area / a.union(b).area > .97
        issue, = outline_differences(a, b, .025)
        assert issue["blocking"] and issue["box"][0] >= 335
    assert not outline_differences(full, box(2, 2, 398, 298), .025)


def test_clear_opening_shift_detected_even_on_wide_span():
    source = evidence()
    layout = layout_data()
    layout["openings"][0].update(offset=1, width=2)
    alignment = {"meters_per_pixel": .01, "origin_px": [0, 0], "image_width": 800, "image_height": 600}
    source.openings_px = [ImageOpening(kind="door", a=[114, 0], b=[314, 0], certainty="clear")]
    issue, = opening_findings(layout, source, alignment)
    assert issue["wall_projection"]["observed_offsets_m"] == [1.14, 3.14]


@pytest.mark.parametrize("provider", ["test-chosen", "deepseek::deepseek-flash"])
@pytest.mark.parametrize("interruption", ["audit", "final"])
def test_account_interruption_resumes_review_before_furnishing(tmp_path, provider, interruption, monkeypatch):
    monkeypatch.setenv("AI_CACHE_ENABLED", "false")
    calls = []

    class Interrupted(PreciseReader):
        recovered = False

        async def generate(self, **kwargs):
            title = kwargs["schema"]["title"]
            audit = is_source_audit(kwargs)
            role = "audit" if audit else "final" if title == "LayoutReviewPatch" else title
            calls.append(role)
            if role == interruption and not self.recovered:
                if provider.startswith("deepseek"):
                    raise CodexError("DeepSeek 账户余额不足，请充值后重试。", http_status=402)
                raise CodexError("quota", detail={"codexErrorInfo": "usageLimitExceeded"})
            result = json.loads(await super().generate(**kwargs))
            if audit:
                result["labels"][0].update(name="厨房", kind="kitchen")
            return json.dumps(result)

    reader = Interrupted()
    with TestClient(review_app(tmp_path, reader, provider)) as client:
        job_id = upload(client, model=provider, recognition_mode="precise")
        failed = wait_job(client, job_id)
        assert failed["status"] == "failed", failed
        assert failed["result"]["failure"]["code"] == "quota_exceeded"
        assert "Furnishing" not in calls
        reader.recovered = True
        resumed = client.post(f"/api/jobs/{job_id}/continue", json={"revision": failed["updated_at"]})
        assert resumed.status_code == 200, resumed.text
        job = wait_job(client, job_id)
        assert job["status"] == "succeeded", job
        assert calls.count("PixelLayoutExtraction") == calls.count("SourceEvidence") == 1
        assert calls.count(interruption) == 2
        assert calls[-1] == "Furnishing"
        assert job["result"]["ai_review"]["status"] == "estimated"


@pytest.mark.parametrize("provider", ["test-chosen", "deepseek::deepseek-flash"])
def test_verified_audit_scale_applies_to_walls_and_openings(tmp_path, provider):
    class AuditScale(PreciseReader):
        async def generate(self, **kwargs):
            result = json.loads(await super().generate(**kwargs))
            if kwargs["schema"]["title"] == "SourceEvidence":
                if is_source_audit(kwargs):
                    points = result["outline_px"]
                    result["dimensions"].append({
                        "a": points[0], "b": points[-1], "meters": 6, "evidence": "左侧总高标注六米",
                    })
                else:
                    result["dimensions"] = []
            return json.dumps(result)

    with TestClient(review_app(tmp_path, AuditScale(), provider)) as client:
        job_id = upload(client, model=provider, recognition_mode="precise")
        job = wait_job(client, job_id)
        assert job["status"] == "succeeded", job
        layout = client.get(job["result"]["layout_url"]).json()
        assert job["result"]["area"] == pytest.approx(48)
        assert layout["openings"][0]["width"] == pytest.approx(.9)
        assert layout["dimension_basis"]["source"] == "image_dimensions"
        assert "10 米" not in layout["scale_note"]
