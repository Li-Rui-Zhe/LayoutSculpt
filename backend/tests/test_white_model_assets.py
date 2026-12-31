import json

import pytest
from fastapi.testclient import TestClient
from pydantic import ValidationError

from backend.app.ai_requests import furnishing_schema
from backend.app.glb_builder import white_meshes
from backend.app.quality import (
    finish_design,
    furnishing_issues,
    prepare_generated_furnishing,
)
from backend.app.schemas import Furnishing, Furniture, Layout
from backend.app.white_furniture import WHITE_FURNITURE, white_template_input
from backend.tests.test_workflow import (
    FakeCodex,
    app_for,
    image_bytes,
    layout_data,
    wait_job,
)


def test_model_cannot_assign_catalog_provenance():
    fields = furnishing_schema(Furnishing, library=True)["$defs"]["Furniture"][
        "properties"
    ]
    assert "panorama_asset" not in fields
    assert "use_id" not in fields
    assert "white_template" not in fields
    for mode in ("model", None):
        basic = furnishing_schema(Furnishing, library=False, creation_mode=mode)
        assert "white_template" not in basic["$defs"]["Furniture"]["properties"]


def piece(key, x=4, y=3, **changes):
    entry = WHITE_FURNITURE[key]
    w, d, h = entry["size"]
    return Furniture.model_validate(
        {
            "kind": entry["kind"],
            "room_id": "living",
            "white_template": key,
            "width": w,
            "depth": d,
            "height": h,
            "x": x,
            "y": y,
            "rotation": 0,
            **changes,
        }
    )


def test_planner_can_select_and_export_every_template():
    fields = furnishing_schema(Furnishing, library=False, creation_mode="roam")["$defs"]["Furniture"][
        "properties"
    ]
    assert "asset_id" not in fields
    assert set(fields["white_template"]["anyOf"][0]["enum"]) == WHITE_FURNITURE.keys()
    templates = white_template_input()
    items = [piece(key) for key in WHITE_FURNITURE]
    meshes = white_meshes([item.model_dump() for item in items])
    for index, item in enumerate(items):
        assert item.white_template in templates[item.kind]
        _, mesh = meshes[index]
        assert mesh.extents[[0, 2]] == pytest.approx([item.width, item.depth])
        assert len(mesh.vertex_normals) == len(mesh.vertices)
    assert piece("chaiseLeft", kind="bed").white_template is None
    with pytest.raises(ValidationError):
        piece("chaiseLeft", kind="model")


def test_use_ids_are_unique_valid_and_scoped_to_the_requested_kinds():
    from typing import get_args

    from backend.app.schemas import RoomKind
    from backend.app.white_furniture import planning_uses

    seen = set()
    for key, entry in WHITE_FURNITURE.items():
        ids = set(entry["catalog"])
        assert not ids.intersection(seen), key
        seen.update(ids)
        for use_id in entry.get("uses", {}):
            assert use_id in ids
            assert piece(key, use_id=use_id).use_id == use_id
        for kind, defaults in entry.get("room_defaults", {}).items():
            assert kind in get_args(RoomKind)
            assert defaults and set(defaults) <= ids
    fields = furnishing_schema(Furnishing, library=False, needed={"bed"})["$defs"]["Furniture"]["properties"]
    assert set(fields["use_id"]["anyOf"][0]["enum"]) == set(planning_uses({"bed"}))
    assert "counter_sink" not in planning_uses({"bed"})
    assert "bed_kids" in planning_uses({"bed"})
    with pytest.raises(ValidationError):
        piece("bedDouble", use_id="bed_kids")
    with pytest.raises(ValidationError):
        piece("chair", use_id="unknown")


def test_invalid_mesh_only_falls_back_for_affected_dimensions():
    chair = piece("chair").model_dump()
    table = piece("roundTable").model_dump()
    meshes = white_meshes([chair, {**chair, "width": 0}, table, chair])
    assert set(meshes) == {0, 2, 3}
    assert meshes[0][1] is meshes[3][1]
    assert meshes[2][1].extents[0] == pytest.approx(table["width"])


def test_mounts_worktops_and_passage_use_final_geometry():
    data = layout_data()
    data["openings"][0]["kind"] = "passage"
    layout = Layout.model_validate(data)
    plan = Furnishing(
        items=[
            piece("laptop", y=2.7),
            piece("cornerDesk"),
            piece("wallAC", 4, 0.2),
            piece("wallAC", 1, 4),
            piece("towerAC", 1.45, 0.3),
            piece("sinkCounter", 6, 4),
            piece("microwave", 6, 4),
            piece("laptop", 4.4, 3.4),
        ],
        notes=[],
    )
    fitted = prepare_generated_furnishing(plan, layout)
    assert [item.white_template for item in fitted.items] == [
        "laptop",
        "cornerDesk",
        "wallAC",
        "sinkCounter",
    ]
    assert fitted.items[0].elevation == fitted.items[1].height
    assert fitted.items[2].elevation == 2.1
    assert plan.items[0].elevation == 0


def test_round_table_chair_faces_center_only_in_automatic_design():
    layout = Layout.model_validate(layout_data())
    plan = Furnishing(
        items=[piece("roundTable", width=1.3), piece("chair", 4.8, 2.2)], notes=[]
    )
    fitted = prepare_generated_furnishing(plan, layout)
    assert fitted.items[0].width == fitted.items[0].depth == 1.1
    assert finish_design(layout, fitted)[1].items[1].rotation == 45
    assert finish_design(layout, fitted, automatic=False)[1].items[1].rotation == 0


def test_round_table_corners_have_no_support_and_short_beds_are_distinct():
    layout = Layout.model_validate(layout_data())
    table = piece("roundTable")
    laptop = piece("laptop", x=4.35, y=3.35, placement_surface="countertop", elevation=0.75)
    plan = Furnishing(items=[table, laptop], notes=[])
    assert any("台面支撑" in issue for issue in furnishing_issues(plan, layout))
    laptop.x, laptop.y = table.x, table.y
    assert not furnishing_issues(plan, layout)
    child_bed = piece("bedSingle", name="儿童短床", use_id="bed_kids", width=0.8, depth=1.65)
    beds = Furnishing(items=[piece("crib", 1, 3), child_bed], notes=[])
    assert not furnishing_issues(beds, layout)
    child_bed.name = "Kids bed"
    assert not furnishing_issues(beds, layout)
    child_bed.use_id = None
    child_bed.name = "儿童短床"
    assert any("基本使用要求" in issue for issue in furnishing_issues(beds, layout))


def test_basic_workflow_carries_templates_through_local_completion(tmp_path):
    class WhitePlanner(FakeCodex):
        async def generate(self, **kwargs):
            if kwargs["schema"]["title"] != "Furnishing":
                return await super().generate(**kwargs)
            prompt = kwargs["prompt"]
            payload = json.loads(prompt.split("Input data:\n", 1)[1])
            assert "chaiseRight" in payload["white_templates"]["sofa"]
            for group in payload["white_templates"].values():
                assert all(spec[0].isascii() for spec in group.values())
            assert all(label.isascii() for _, label in payload["furniture_uses"].values())
            if '"completion_only":true' in prompt:
                fields = kwargs["schema"]["$defs"]["Furniture"]["properties"]
                assert set(fields["kind"]["enum"]) == {"sofa", "armchair"}
                assert "bedDouble" not in prompt
                assert "roundTable" in prompt  # Already placed, still needed for clearance.
                assert "roundTable" not in fields["white_template"]["anyOf"][0]["enum"]
            item = (
                piece("chaiseRight", 2, 3)
                if '"completion_only":true' in prompt
                else piece("roundTable", 6, 3)
            )
            return json.dumps(
                {"items": [item.model_dump(exclude_unset=True)], "notes": []}
            )

    with TestClient(app_for(tmp_path, WhitePlanner())) as client:
        response = client.post(
            "/api/jobs",
            files={"file": ("plan.png", image_bytes(), "image/png")},
            data={"furniture_mode": "basic", "creation_mode": "roam"},
        )
        job = wait_job(client, response.json()["id"])
        assert job["status"] == "succeeded", job.get("error")
        result = client.get(job["result"]["layout_url"]).json()
        assert [i["white_template"] for i in result["furniture"]] == [
            "roundTable",
            "chaiseRight",
        ]


@pytest.mark.parametrize("requirements", ["", "卧室不要床", "No bed in the bedroom."])
def test_roam_locally_fills_missing_bed_and_rebuild_keeps_white_mode(tmp_path, requirements):
    class BedroomPlanner(FakeCodex):
        async def generate(self, **kwargs):
            result = json.loads(await super().generate(**kwargs))
            title = kwargs["schema"]["title"]
            if title in {"PixelLayoutExtraction", "LayoutExtraction", "SourceEvidence"}:
                rooms = result["labels"] if title == "SourceEvidence" else result["rooms"]
                rooms[0].update(name="卧室", kind="bedroom")
            if title in {"Furnishing", "FurnishingPlan"}:
                assert '"completion_only":true' not in kwargs["prompt"]
                assert '"white_templates"' in kwargs["prompt"]
                result["items"] = [piece("roundTable", 4, 3).model_dump()]
                if requirements:
                    result["design_intent"]["rooms"] = [
                        {"room_id": "living", "intended_use": "bedroom", "excluded_furniture": ["bed"]}
                    ]
            return json.dumps(result)

    planner = BedroomPlanner()
    with TestClient(app_for(tmp_path, planner)) as client:
        response = client.post(
            "/api/jobs",
            files={"file": ("plan.png", image_bytes(), "image/png")},
            data={"furniture_mode": "basic", "creation_mode": "roam", "notes": requirements,
                  "collaboration": "false"},
        )
        first = wait_job(client, response.json()["id"])
        assert first["status"] == "succeeded", first.get("error")
        assert first["result"]["quality"]["furnishing_complete"]
        result = client.get(first["result"]["layout_url"]).json()
        expected = ["roundTable"] if requirements else ["roundTable", "bedDouble"]
        assert [item["white_template"] for item in result["furniture"]] == expected
        assert sum(call["schema"]["title"] in {"Furnishing", "FurnishingPlan"} for call in planner.calls) == 1
        response = client.post(f"/api/jobs/{first['id']}/rebuild?replan=true")
        rebuilt = wait_job(client, response.json()["id"])
        assert rebuilt["status"] == "succeeded", rebuilt.get("error")
        assert rebuilt["options"]["furniture_mode"] == "basic"


@pytest.mark.parametrize("missing_table", [False, True])
def test_dining_pair_is_completed_locally_even_if_table_arrives_late(tmp_path, missing_table):
    class DiningPlanner(FakeCodex):
        async def generate(self, **kwargs):
            result = json.loads(await super().generate(**kwargs))
            title = kwargs["schema"]["title"]
            if title in {"PixelLayoutExtraction", "LayoutExtraction", "SourceEvidence"}:
                rooms = result["labels"] if title == "SourceEvidence" else result["rooms"]
                rooms[0].update(name="餐厅", kind="dining")
            if title == "Furnishing":
                completion = '"completion_only":true' in kwargs["prompt"]
                items = [] if missing_table and not completion else [piece("roundTable").model_dump()]
                result = {"items": items, "notes": []}
            return json.dumps(result)

    planner = DiningPlanner()
    with TestClient(app_for(tmp_path, planner)) as client:
        response = client.post(
            "/api/jobs",
            files={"file": ("plan.png", image_bytes(), "image/png")},
            data={"furniture_mode": "basic", "creation_mode": "roam", "collaboration": "false"},
        )
        job = wait_job(client, response.json()["id"])
        assert job["status"] == "succeeded" and job["result"]["quality"]["furnishing_complete"]
        result = client.get(job["result"]["layout_url"]).json()
        assert [item["white_template"] for item in result["furniture"]] == ["roundTable", "chair", "chair"]
        assert sum(call["schema"]["title"] == "Furnishing" for call in planner.calls) == 1 + missing_table


def test_counter_geometry_follows_use_not_labels():
    from unittest.mock import Mock

    from backend.app.furniture_details import kitchen_details

    for use_id, name, expected in [
        ("counter_sink", "Sink base cabinet", "sink_rim"),
        ("counter_hob", "水槽旁的柜子", "cooktop"),
        (None, "水槽旁备餐台", None),
    ]:
        builder = Mock()
        kitchen_details(builder, {"kind": "counter", "use_id": use_id, "name": name,
                                  "width": 1.2, "depth": .6, "height": .9})
        parts = [call.args[0] for call in builder.method_calls]
        assert (parts[0] if parts else None) == expected


def test_wet_room_use_survives_renaming():
    from backend.app.furnishing_quality import functional_gaps

    for kind, expected in [("bathroom", {"toilet", "sink"}), ("shower_room", set()), ("sauna", set())]:
        for name in ("独立淋浴间", "Shower room 1", "客厅"):
            data = layout_data()
            data["rooms"][0].update(kind=kind, name=name)
            gaps = functional_gaps(Layout.model_validate(data), Furnishing(items=[], notes=[]))
            assert {gap["need_code"] for gap in gaps} == expected
