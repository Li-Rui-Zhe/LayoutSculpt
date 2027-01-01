"""Keep identifiers independent of display text in APIs, AI contracts and assets."""

import ast
import hashlib
import json
import re
import struct
from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from pydantic import ValidationError

from backend.app.ai_contracts import (
    CHECKS,
    LayoutReviewPatch,
    apply_review_patch,
    pack_layout,
)
from backend.app.ai_requests import furnishing_schema, review_schema
from backend.app.config import Settings
from backend.app.consistency import structure_hash
from backend.app.furniture_local import FurnitureLocalRequest
from backend.app.interior_image import ImageContext
from backend.app.local_review import LocalReviewRequest
from backend.app.main import create_app
from backend.app.project_ids import normalize_review_ids
from backend.app.recognition_checkpoint import checkpoint_candidate
from backend.app.recognition_contract import (
    RecognitionContract,
    RecognitionExtraction,
    validate_recognition,
)
from backend.app.schemas import FurnishingPlan, Layout
from backend.app.source_evidence import PixelLayoutExtraction
from backend.app.store import Store
from backend.app.wall_evidence import apply_wall_detail
from backend.tests.test_structure_review import payload, pending
from backend.tests.test_workflow import (
    FakeCodex,
    app_for,
    create_job,
    furniture_data,
    image_bytes,
    layout_data,
    wait_job,
)

ROOT = Path(__file__).resolve().parents[2]
CODE_FIELDS = {
    "id",
    "kind",
    "type",
    "category",
    "family",
    "variant",
    "style",
    "finish",
    "role",
    "status",
    "code",
    "method",
    "mode",
    "use_id",
    "sample_object_id",
    "fixture_id",
    "white_template",
    "asset_family",
    "placement_surface",
    "wall_id",
    "room_id",
    "render_style",
    "garden_group",
}


def is_code(key):
    return isinstance(key, str) and (
        key in CODE_FIELDS or key.endswith(("_code", "_kind", "_mode", "_id"))
    )


def entries(value):
    if isinstance(value, dict):
        for key, child in value.items():
            yield key, child
            yield from entries(child)
    elif isinstance(value, list):
        for child in value:
            yield from entries(child)


def test_stage_code_is_independent_of_terminal_status():
    row = dict(stage="unrecognized", status="succeeded", options="{}", result=None)
    assert Store.decode(row)["stage_code"] is None
    assert Store.decode({**row, "stage": "sample_copy"})["stage_code"] == "sample_copy"


def test_drafts_validate_identifiers_without_requiring_complete_geometry(tmp_path):
    item = dict(name="客厅空调", asset_family="airConditioner", edit_group="一组")
    document = {
        "layout": {"title": "新家", "scale_note": "按尺寸线", "warnings": ["请检查尺寸"]},
        "furniture": {"items": [item], "notes": ["保留原来的书桌"]},
    }
    with TestClient(app_for(tmp_path, FakeCodex())) as client:
        endpoint = "/api/drafts/edit:new"
        assert client.post(endpoint, json=dict(revision=0, document=document)).status_code == 200
        saved = client.get(endpoint).json()
        assert saved["document"] == document
        for key, invalid in [
            ("edit", {"style": "现代"}),
            ("edit", {"status": "完成"}),
            ("edit", {"type": "户型"}),
            ("edit", {"layout": {"room_uses": {"name": "卧室"}}}),
            ("edit", {"furniture": {"items": [{**item, "asset_family": "空调"}]}}),
            ("edit", {"layout": {"walls": [{"material_left": "白墙"}]}}),
            ("edit", {"layout": {"room_uses": {"主卧": "bedroom"}}}),
            ("structure", {"rooms": [{"id": "主卧"}]}),
            ("diy", {"parts": [{"shape": "圆柱"}]}),
            ("studio", {"roomFloors": {"r1": "木地板"}}),
            ("library", {"favorites": ["空调"]}),
        ]:
            response = client.post(f"/api/drafts/{key}:new", json={
                "revision": int(key == "edit"), "document": invalid,
            })
            assert response.status_code == 422, (key, response.text)
        assert client.get(endpoint).json() == saved


def test_model_cannot_supply_editor_ids_in_artifacts_or_cache(tmp_path):
    class ExtraFields(FakeCodex):
        async def generate(self, **kwargs):
            result = json.loads(await super().generate(**kwargs))
            title = kwargs["schema"]["title"]
            if title == "LayoutExtraction":
                result["rooms"][0].update(id="起居室", edit_id="房间编号", edit_locked=True)
                result["walls"][0]["id"] = result["openings"][0]["wall_id"] = "北墙"
            if title in {"Furnishing", "FurnishingPlan"}:
                result["items"][0].update(
                    room_id="room_1", edit_id="家具甲", asset_family="沙发",
                    parent_furniture_id="家具乙", edit_hidden=True,
                )
            return json.dumps(result)

    model = ExtraFields()
    with TestClient(app_for(tmp_path, model)) as client:
        for attempt in range(2):
            response = client.post(
                "/api/jobs", files={"file": ("plan.png", image_bytes(), "image/png")},
                data={"review_mode": "preview", "collaboration": "false", "furniture_mode": "basic"},
            )
            job = wait_job(client, response.json()["id"], timeout=30)
            assert job["status"] == "succeeded", job
            saved = client.get(job["result"]["layout_url"]).json()
            assert saved["rooms"][0]["name"] == "客厅"
            assert not saved["rooms"][0]["edit_locked"]
            assert not saved["furniture"][0]["edit_hidden"]
            if attempt == 0:
                calls = len(model.calls)
        assert calls and len(model.calls) == calls
    assert list((tmp_path / "ai-cache").rglob("*.json"))
    for path in tmp_path.rglob("*.json"):
        for key, value in entries(json.loads(path.read_text(encoding="utf-8"))):
            if is_code(key) and isinstance(value, str):
                assert value.isascii(), (path, key, value)


def test_api_and_ai_schema_identifiers(tmp_path):
    schemas = [
        create_app(Settings(data_dir=tmp_path)).openapi(),
        RecognitionContract.model_json_schema(),
        PixelLayoutExtraction.model_json_schema(),
        review_schema(),
        furnishing_schema(FurnishingPlan, library=True, creation_mode="model"),
        furnishing_schema(FurnishingPlan, library=False, creation_mode="roam"),
    ]
    for schema in schemas:
        for key, value in entries(schema):
            if key == "properties":
                for field, spec in value.items():
                    assert field.isascii(), field
                    if is_code(field) and isinstance(spec.get("default"), str):
                        assert spec["default"].isascii(), field
            if key in {"enum", "const"}:
                assert json.dumps(value, ensure_ascii=False).isascii(), value


def test_asset_and_shared_identifiers():
    for folder in ("assets", "shared", "public/models"):
        for path in (ROOT / folder).rglob("*.json"):
            for key, value in entries(json.loads(path.read_text(encoding="utf-8"))):
                assert key.isascii(), (path, key)
                if isinstance(value, dict) and value.keys() == {"zh", "en"}:
                    continue
                if is_code(key) or key in {
                    "rooms",
                    "tags",
                    "styles",
                    "catalog",
                    "shared_families",
                }:
                    assert json.dumps(value, ensure_ascii=False).isascii(), (
                        path,
                        key,
                        value,
                    )


def test_bundled_glb_identifiers_and_revisions():
    furniture = json.loads((ROOT / "assets/furniture/catalog.json").read_text(encoding="utf-8"))
    revisions = {
        ROOT / "assets/furniture/glb" / (item["kind"] + ".glb"): item.get("sha256")
        for item in furniture["items"]
    }
    lights = json.loads((ROOT / "frontend/src/library/lightingCatalog.json").read_text(encoding="utf-8"))
    sample = json.loads((ROOT / "frontend/src/showcase.json").read_text(encoding="utf-8"))
    for item in [*lights, sample]:
        path = ROOT / "public" / item["model_url"].split("?")[0].lstrip("/")
        revisions[path] = item["revision"]
    for folder in ("assets", "public"):
        for path in (ROOT / folder).rglob("*.glb"):
            raw = path.read_bytes()
            if revision := revisions.get(path):
                assert hashlib.sha256(raw).hexdigest().startswith(revision), path
            length = struct.unpack_from("<I", raw, 12)[0]
            tree = json.loads(raw[20 : 20 + length])
            for section in ("nodes", "meshes", "materials"):
                for part in tree.get(section, []):
                    assert part.get("name", "").isascii(), (path, section, part.get("name"))
            for key, value in entries(tree):
                if is_code(key) and isinstance(value, str):
                    assert value.isascii(), (path, key, value)


def test_blender_categories_match_published_catalog():
    tree = ast.parse((ROOT / "tools/build_asset_library.py").read_text(encoding="utf-8"))
    groups = next(ast.literal_eval(node.value) for node in tree.body
                  if isinstance(node, ast.Assign) and field_name(node.targets[0]) == "CATEGORIES")
    items = json.loads((ROOT / "assets/furniture/catalog.json").read_text(encoding="utf-8"))["items"]
    published = {item["kind"]: item["category"] for item in items}
    for room, kinds in groups.items():
        for kind in kinds:
            assert published[kind] == room, kind


def literal_values(node):
    if isinstance(node, ast.Constant) and isinstance(node.value, str):
        yield node.value
    elif isinstance(node, ast.IfExp):
        yield from literal_values(node.body)
        yield from literal_values(node.orelse)
    elif isinstance(node, (ast.JoinedStr, ast.List, ast.Tuple, ast.Set, ast.BinOp)):
        for child in ast.iter_child_nodes(node):
            yield from literal_values(child)


def field_name(node):
    if isinstance(node, ast.Attribute):
        return node.attr
    if isinstance(node, ast.Name):
        return node.id
    if isinstance(node, ast.Subscript):
        return field_name(node.slice)
    if isinstance(node, ast.Constant):
        return node.value
    if (
        isinstance(node, ast.Call)
        and isinstance(node.func, ast.Attribute)
        and node.func.attr == "get"
        and node.args
    ):
        return field_name(node.args[0])
    return None


def code_values(tree):
    for node in ast.walk(tree):
        if isinstance(node, ast.Dict):
            for key, value in zip(node.keys, node.values, strict=True):
                if is_code(field_name(key)):
                    yield value
        elif (
            isinstance(node, ast.keyword)
            and is_code(node.arg)
            or isinstance(node, ast.Assign)
            and any(is_code(field_name(t)) for t in node.targets)
        ):
            yield node.value
        elif isinstance(node, ast.Compare):
            if is_code(field_name(node.left)):
                yield from node.comparators
            elif is_code(field_name(node.comparators[0])):
                yield node.left


@pytest.mark.parametrize("directory", ["backend/app", "scripts", "tools"])
def test_backend_uses_codes_for_business_fields(directory):
    violations = []
    for path in (ROOT / directory).rglob("*.py"):
        tree = ast.parse(path.read_text(encoding="utf-8"))
        for node in ast.walk(tree):
            if isinstance(node, ast.Compare):
                operands = [node.left, *node.comparators]
            elif isinstance(node, ast.Dict):
                operands = node.keys
            elif isinstance(node, ast.Subscript):
                operands = [node.slice]
            elif isinstance(node, ast.Call) and field_name(node.func) in {
                "startswith", "endswith", "find", "rfind", "index", "get", "setdefault",
                "match", "search", "fullmatch", "compile", "findall", "finditer",
            }:
                operands = node.args[:1]
            elif isinstance(node, ast.MatchValue):
                operands = [node.value]
            else:
                continue
            for operand in operands:
                for value in literal_values(operand):
                    if re.search(r"[\u3400-\u9fff]", value):
                        violations.append((str(path.relative_to(ROOT)), node.lineno, value))
        for node in code_values(tree):
            for value in literal_values(node):
                if not value.isascii():
                    violations.append((str(path.relative_to(ROOT)), node.lineno, value))
    assert not violations, violations


def test_statistics_use_failure_codes_independently_of_message_language():
    from scripts.report_generation_success import category

    for text in ("请求超时", "Request timed out"):
        assert category({"code": "timeout", "message": text}) == "timeout"
        assert category({"code": "interrupted", "message": text}) == "service_interruption"
    assert category({"error_code": "confirmChangedSource", "code": "unknown"}) == "structure_confirmation"
    assert category({"code": "invalid_contract"}) == "response_schema"
    assert category({"code": "model_unavailable"}) == "model_compatibility"
    assert category(None) == "other"


def test_public_error_codes_are_registered():
    errors = json.loads((ROOT / "shared/api-errors.json").read_text(encoding="utf-8"))
    positions = {
        "ApiError": 1, "PublicInputError": 0, "error_payload": 0,
        "error_text": 0, "diagnostic": 0, "InstallError": 0, "LayoutLensIssue": 1,
    }
    for path in (ROOT / "backend/app").rglob("*.py"):
        tree = ast.parse(path.read_text(encoding="utf-8"))
        for node in ast.walk(tree):
            if not isinstance(node, ast.Call):
                continue
            name = field_name(node.func)
            assert name != "HTTPException", (path, node.lineno, "Use ApiError")
            if name not in positions:
                continue
            index = positions[name]
            value = node.args[index] if len(node.args) > index else next(
                kw.value for kw in node.keywords if kw.arg == "code"
            )
            if isinstance(value, ast.BinOp):
                # Dynamic input/AI error families share a prefix, not a literal key.
                assert isinstance(value.left, ast.Constant) and value.left.value in {
                    "input_", "ai_"
                }, (path, node.lineno)
                continue
            for code in literal_values(value):
                assert code in errors, (path, node.lineno, code)
                if name in {"diagnostic", "LayoutLensIssue"}:
                    params = {kw.arg for kw in node.keywords}
                    expected = set(re.findall(r"{{(\w+)}}", errors[code]["en"]))
                    assert params == expected, (path, node.lineno, code, expected)


def test_backend_exceptions_and_logs_are_language_independent():
    violations = []
    log_methods = {"debug", "info", "warning", "error", "exception", "critical", "log"}
    for path in (ROOT / "backend/app").rglob("*.py"):
        tree = ast.parse(path.read_text(encoding="utf-8"))
        for node in ast.walk(tree):
            if isinstance(node, ast.Raise):
                expression = node.exc
            elif isinstance(node, ast.Call) and field_name(node.func) in log_methods:
                expression = node
            else:
                continue
            if expression is not None and any(
                isinstance(child, ast.Constant)
                and isinstance(child.value, str)
                and re.search(r"[\u3400-\u9fff]", child.value)
                for child in ast.walk(expression)
            ):
                violations.append((str(path.relative_to(ROOT)), node.lineno))
    assert not violations, violations


def test_confirm_and_edit_require_stable_references_and_preserve_names(tmp_path):
    with TestClient(app_for(tmp_path, FakeCodex())) as client:
        job = pending(client, create_job(client)["id"])
        path = f"/api/jobs/{job['id']}"
        request = payload(client, job)
        layout = request["layout"]
        layout["walls"][0]["id"] = layout["openings"][0]["wall_id"] = "北墙"
        assert client.post(path + "/confirm-structure", json=request).status_code == 422
        layout["walls"][0]["id"] = layout["openings"][0]["wall_id"] = "wall_2"
        assert client.post(path + "/confirm-structure", json=request).status_code == 200
        confirmed = wait_job(client, job["id"])
        assert confirmed["status"] == "succeeded", confirmed
        saved = client.get(confirmed["result"]["layout_url"]).json()
        assert saved["walls"][0]["id"] == saved["openings"][0]["wall_id"] == "wall_2"
        assert structure_hash(saved) == confirmed["result"]["consistency"]["confirmation"]["structure_hash"]

        layout["rooms"][0].update(id="room_1", name="主卧", kind="卧室")
        layout["room_uses"] = {"room_1": "bedroom"}
        layout["dimension_basis"] = {
            "source": "user_reference",
            "anchors": [
                {"wall_id": "wall_2", "meters": 8, "source": "measured"},
                {"wall_id": "removed_wall", "meters": 3, "source": "measured"},
            ],
        }
        furniture = furniture_data()
        sofa = furniture["items"][0]
        sofa.update(room_id="room_1", name="小沙发", edit_id="edit_2")
        furniture["items"].append(
            {**sofa, "x": 5, "edit_id": "edit_1", "parent_furniture_id": "edit_2"}
        )
        edit = {"name": "修改方案", "layout": layout, "furniture": furniture}
        assert client.post(path + "/edit", json=edit).status_code == 422
        layout["rooms"][0]["kind"] = "bedroom"
        sofa["asset_family"] = "沙发"
        assert client.post(path + "/edit", json=edit).status_code == 422
        sofa["asset_family"] = "sofa"
        anchor = layout["dimension_basis"]["anchors"][1]
        anchor["wall_id"] = "已拆墙"
        assert client.post(path + "/edit", json=edit).status_code == 422
        anchor["wall_id"] = "removed_wall"
        response = client.post(path + "/edit", json=edit)
        assert response.status_code == 201, response.text
        edited = wait_job(client, response.json()["id"])
        assert edited["status"] == "succeeded", edited
        saved = client.get(edited["result"]["layout_url"]).json()
        assert saved["rooms"][0]["name"] == "主卧"
        assert saved["room_uses"] == {"room_1": "bedroom"}
        assert edited["result"]["quality"]["design_intent"]["rooms"][0]["room_id"] == "room_1"
        first, second = saved["furniture"]
        assert first["name"] == "小沙发" and first["asset_family"] == "sofa"
        assert first["room_id"] == second["room_id"] == saved["rooms"][0]["id"] == "room_1"
        assert first["edit_id"] == second["parent_furniture_id"] == "edit_2"
        measured, missing = saved["dimension_basis"]["anchors"]
        assert saved["walls"][0]["id"] == saved["openings"][0]["wall_id"] == measured["wall_id"] == "wall_2"
        assert missing["wall_id"] == "removed_wall"
        assert missing["wall_id"] not in {wall["id"] for wall in saved["walls"]}


def test_local_ai_rejects_unstable_references_before_requesting_a_patch():
    layout = layout_data()
    furniture = furniture_data()
    furniture["items"][0].update(edit_id="sofa_1", name="小沙发")
    layout["walls"][1]["id"] = "侧墙"
    with pytest.raises(ValidationError, match="Invalid project identifier"):
        LocalReviewRequest(layout=layout, furniture=furniture, target_type="walls", target_id="w0")
    with pytest.raises(ValidationError, match="Invalid project identifier"):
        FurnitureLocalRequest(
            name="设计", layout=layout, furniture=furniture, target_id="sofa_1", notes="挪一下"
        )


def test_panorama_room_references_are_identifiers():
    context = {"framing": "panorama", "roomId": "room_1", "roomName": "主卧"}
    assert ImageContext(**context).roomName == "主卧"
    with pytest.raises(ValidationError):
        ImageContext(**{**context, "roomId": "主卧"})
    with pytest.raises(ValidationError):
        ImageContext(**context, anchors=[dict(index=0, x=10, y=50, kind="bed", room="主卧", span=10)])


def test_recognition_preserves_names_and_remaps_wall_references():
    data = layout_data()
    data["rooms"][0]["id"] = "客厅"
    data["walls"][0]["id"] = data["openings"][0]["wall_id"] = "北墙"
    data["walls"][1]["id"] = "wall_1"
    wire = pack_layout(data)
    wire["input_check"] = {
        "status": "usable",
        "reason": "none",
        "evidence": "可见完整轮廓",
    }
    result = validate_recognition(RecognitionExtraction.model_validate(wire))
    assert result.rooms[0].name == "客厅"
    assert result.rooms[0].id == "room_1"
    assert result.walls[0].id == result.openings[0].wall_id == "wall_2"
    assert result.walls[1].id == "wall_1"
    recovered, review = checkpoint_candidate(wire, [])
    assert review["can_continue"] and recovered == result.model_dump()

    original = Layout.model_validate(data)
    patch = {
        "base_revision": structure_hash(original),
        "checks": sorted(CHECKS),
        "summary": "保留",
        "warnings": [],
    }
    assert apply_review_patch(original, patch) == original
    wire["openings"][0]["wall_id"] = "wall_2"
    with pytest.raises(ValueError, match="门窗引用不存在"):
        validate_recognition(RecognitionExtraction.model_validate(wire))


def test_checkpoint_uses_one_id_for_edits_adjustments_and_openings():
    wire = pack_layout(layout_data())
    wire["walls"][0]["id"] = wire["openings"][0]["wall_id"] = "北墙"
    wire["rooms"][0]["id"] = "客厅"
    wire["walls"][0]["b"][0] += 1
    candidate, review = checkpoint_candidate(wire, [])
    assert not review["can_continue"]
    assert candidate["rooms"][0]["id"] == "room_1"
    assert candidate["rooms"][0]["name"] == "客厅"
    assert candidate["walls"][0]["id"] == candidate["openings"][0]["wall_id"] == "wall_1"
    assert "wall_1" in review["blocking_issues"][0]

    wire["walls"][0]["b"][0] -= 0.94
    recovered, review = checkpoint_candidate(wire, [])
    assert review["can_continue"]
    assert recovered["walls"][0]["id"] == "wall_1"
    assert "wall_1" in review["adjustments"][0]

    wire["openings"][0]["wall_id"] = "wall_1"
    invalid, review = checkpoint_candidate(wire, [])
    assert not review["can_continue"]
    assert invalid["walls"][0]["id"] != invalid["openings"][0]["wall_id"]

    wire["walls"][1]["id"] = wire["openings"][0]["wall_id"] = "北墙"
    duplicate, review = checkpoint_candidate(wire, [])
    assert not review["can_continue"]
    assert duplicate["walls"][0]["id"] == duplicate["walls"][1]["id"]


def test_wall_detail_checks_original_patch_ids_before_renaming():
    data = layout_data()
    data["rooms"][0]["id"] = "原房间"
    data["rooms"][0]["polygon"] = [
        {"x": 0, "y": 0},
        {"x": 6, "y": 0},
        {"x": 6, "y": 6},
        {"x": 0, "y": 6},
    ]
    data["room_uses"] = {"原房间": "study"}
    data["walls"][1]["id"] = "wall_1"
    candidate = Layout.model_validate(data)
    wall = {"id": "隔墙", "a": [0, 3], "b": [3, 3], "t": 0.16, "h": 2.7, "ext": False}
    passage = {**data["openings"][0], "kind": "passage", "wall_id": wall["id"]}
    patch = {
        "base_revision": structure_hash(candidate),
        "checks": sorted(CHECKS),
        "summary": "补全隔墙",
        "warnings": [],
        "walls": [
            {"id": wall["id"], "action": "add", "value": wall, "evidence": "墙线"}
        ],
        "openings": [{"wall_id": wall["id"], "values": [passage], "evidence": "洞口"}],
    }
    region = (
        [{"span_px": [[0, 300], [300, 300]]}],
        [{"box": [0, 200, 400, 400]}],
        {"origin_px": [0, 0], "meters_per_pixel": 0.01},
    )
    review = LayoutReviewPatch.model_validate(patch)
    result = apply_wall_detail(candidate, review, *region)
    assert result == apply_review_patch(candidate, review)
    assert result.walls[-1].id == result.openings[-1].wall_id == "wall_2"
    assert result.room_uses == {"原房间": "study"}
    assert review.walls[0].id == "隔墙"
    normalized = review.model_copy(deep=True)
    normalize_review_ids(normalized, pack_layout(candidate))
    assert normalized.walls[0].id == normalized.walls[0].value.id == "wall_2"
    assert normalized.openings[0].wall_id == normalized.openings[0].values[0].wall_id == "wall_2"
    assert apply_review_patch(candidate, normalized) == result

    room = {
        "id": "新房间",
        "name": "书房",
        "kind": "study",
        "polygon": [[6, 0], [8, 0], [8, 6], [6, 6]],
    }
    patch["rooms"] = [
        {"id": room["id"], "action": "add", "value": room, "evidence": "分区"}
    ]
    with pytest.raises(ValueError, match="疑点区域外"):
        apply_wall_detail(candidate, LayoutReviewPatch.model_validate(patch), *region)


def test_warning_identity_tracks_codes_parameters_and_origins_across_locales():
    from backend.app.public_errors import (
        diagnostic,
        diagnostic_language,
        message_entry,
        unique_messages,
    )
    from backend.app.store import message_fields
    from backend.app.workflows.warnings import job_warnings

    def localized(language):
        token = diagnostic_language.set(language)
        try:
            return message_fields("reviewTimeout"), message_entry(diagnostic("source_low_resolution", width=500, height=401))
        finally:
            diagnostic_language.reset(token)

    zh, warning = localized("zh")
    en, translated = localized("en")
    assert zh["message"] != en["message"]
    assert unique_messages([zh, en, warning, translated]) == [zh, warning]
    authored = {"message": warning["message"]}
    distinct = [authored, warning, {**warning, "source": "layout"}, {**warning, "source": "furniture"}]
    assert unique_messages(distinct) == distinct
    counts = [message_fields("wallSegments", count=n) for n in (1, 2)]
    assert unique_messages(counts) == counts
    state = {"layout_messages": [zh], "ai_review": {**en, "status": "timed_out"}}
    assert job_warnings(state, [])["warnings"] == [zh["message"]]
