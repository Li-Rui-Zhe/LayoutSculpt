"""Exercise the real planning, validation and resume paths with deterministic AI responses."""

import json

import pytest
from fastapi.testclient import TestClient

from backend.app.schemas import Layout
from backend.tests.test_structure_review import pending
from backend.tests.test_workflow import (
    FakeCodex,
    app_for,
    furniture_data,
    image_bytes,
    layout_data,
    wait_job,
)


def two_bedrooms():
    layout = layout_data()
    layout["rooms"] = [
        {
            "id": key,
            "name": name,
            "kind": "bedroom",
            "polygon": [
                {"x": start + p["x"] / 2, "y": p["y"]} for p in layout["outline"]
            ],
        }
        for key, name, start in [("a", "主卧", 0), ("b", "次卧", 4)]
    ]
    return layout


def piece(room_id, kind, x, y):
    return dict(furniture_data()["items"][0], room_id=room_id, kind=kind, x=x, y=y)


class Planner(FakeCodex):
    def __init__(self, rooms, items, additions=None):
        super().__init__()
        self.intent = {"style_only": False, "rooms": rooms}
        self.items = items
        self.additions = additions or []
        self.requests = []

    async def generate(self, **kwargs):
        schema = kwargs["schema"]
        if schema["title"] not in {"FurnishingPlan", "Furnishing"}:
            return await super().generate(**kwargs)
        payload = json.loads(kwargs["prompt"].split("Input data:\n", 1)[1])
        self.requests.append({**kwargs, "payload": payload})
        if "design_intent" in schema["required"]:
            return json.dumps(
                {"items": self.items, "notes": [], "design_intent": self.intent}
            )
        return json.dumps({"items": self.additions, "notes": []})


def plan_rooms(client, notes, *, furniture_mode="basic"):
    response = client.post(
        "/api/jobs",
        files={"file": ("plan.png", image_bytes(), "image/png")},
        data={
            "review_mode": "manual",
            "notes": notes,
            "furniture_mode": furniture_mode,
            "collaboration": "false",
        },
    )
    assert response.status_code == 201, response.text
    job = pending(client, response.json()["id"])
    confirmed = client.post(
        f"/api/jobs/{job['id']}/confirm-structure",
        json={
            "layout": two_bedrooms(),
            "reviewed": True,
            "revision": job["result"]["revision"],
        },
    )
    assert confirmed.status_code == 200, confirmed.text
    job = wait_job(client, job["id"])
    assert job["status"] == "succeeded", job.get("error")
    return job


def test_cross_room_request_uses_same_catalog_and_snapshot_in_both_languages(tmp_path):
    planner = Planner([], [piece("a", "bed", 2, 2), piece("b", "bed", 6, 3)])
    with TestClient(app_for(tmp_path, planner)) as client:
        assets = client.get("/api/library/assets").json()["items"]
        tower = next(item for item in assets if item.get("catalog_kind") == "aircon_tower")
        planner.items.append({
            **piece("a", "model", 3.5, 5),
            "asset_id": tower["id"],
            "width": tower["dimensions"][0],
            "depth": tower["dimensions"][1],
            "height": tower["dimensions"][2],
        })
        catalogs = []
        for language, notes in (
            ("zh", "主卧放一台圆柱立式空调"),
            ("en", "Place a cylindrical tower air conditioner in the primary bedroom."),
        ):
            client.headers.update({"Accept-Language": language})
            job = plan_rooms(client, notes, furniture_mode="library")
            request = planner.requests[-1]
            assert f"output_language={language}" in request["instructions"]
            assert notes in request["prompt"]
            assert "auto_name" not in request["schema"]["$defs"]["Furniture"]["properties"]
            catalog = request["payload"]["furniture_assets"]
            catalogs.append(catalog)
            candidate = next(item for item in catalog if item["asset_id"] == tower["id"])
            assert candidate["name"] == "Cylindrical tower air conditioner"
            assert all("name_en" not in item and item["name"].isascii() for item in catalog)
            layout = client.get(job["result"]["layout_url"]).json()
            placed = next(item for item in layout["furniture"] if item.get("source_asset_id") == tower["id"])
            assert placed["room_id"] == "a" and placed["asset_id"].startswith("snapshot:")
            assert placed["auto_name"] is True
            assert placed["panorama_asset"]["catalog_kind"] == "aircon_tower"
            report = client.get(f"/api/jobs/{job['id']}/report?lang=en")
            assert "Cylindrical tower air conditioner" in report.text
        assert len(planner.requests) == 2
        assert catalogs[0] == catalogs[1]


@pytest.mark.parametrize(
    "notes", ["主卧改成书房", "Use the primary bedroom as a study."]
)
def test_converted_primary_room_does_not_trigger_an_extra_bed_request(tmp_path, notes):
    planner = Planner(
        [{"room_id": "a", "intended_use": "study", "excluded_furniture": []}],
        [piece("a", "desk", 2, 2), piece("a", "chair", 2, 3), piece("b", "bed", 6, 3)],
    )
    with TestClient(app_for(tmp_path, planner)) as client:
        job = plan_rooms(client, notes)
        result = job["result"]
        assert result["delivery_status"] == "ready"
        assert result["quality"]["functional_gaps"] == []
        assert result["quality"]["design_intent"] == planner.intent
        assert len(planner.requests) == 1 and notes in planner.requests[0]["prompt"]
        layout = client.get(result["layout_url"]).json()
        assert [room["kind"] for room in layout["rooms"]] == ["bedroom", "bedroom"]
        assert any(
            light["kind"] == "downlight" and light["x"] == 2
            for light in layout["lights"]
        )
        assert [(f["room_id"], f["kind"]) for f in layout["furniture"]] == [
            ("a", "desk"),
            ("a", "chair"),
            ("b", "bed"),
        ]
        assert "design_intent" not in layout
        assert layout["room_uses"] == {"a": "study"}


@pytest.mark.parametrize("notes", ["主卧，不要床", "No bed in the primary bedroom."])
def test_exclusion_survives_room_correction_completion_resume_and_rebuild(
    tmp_path, notes
):
    planner = Planner(
        [{"room_id": "a", "intended_use": "bedroom", "excluded_furniture": ["bed"]}],
        [piece("a", "desk", 2, 2), piece("b", "bed", 2, 4)],
    )
    with TestClient(app_for(tmp_path, planner)) as client:
        job = plan_rooms(client, notes)
        quality = job["result"]["quality"]
        assert quality["pending_furniture"] == ["b"]
        assert len(planner.requests) == 2
        assert quality["furniture_count"] == 1
        planner.additions = [piece("b", "bed", 6, 3)]
        resumed = client.post(f"/api/jobs/{job['id']}/rebuild?replan=true")
        result = wait_job(client, resumed.json()["id"])["result"]
        assert result["delivery_status"] == "ready"
        assert len(planner.requests) == 3
        for request in planner.requests[1:]:
            assert "design_intent" not in request["schema"]["properties"]
            assert request["payload"]["missing_functions"] == [
                {key: gap[key] for key in ("room_id", "room_name", "need_code", "kinds")}
                for gap in quality["functional_gaps"]
            ]
            assert request["payload"]["design_intent"] == planner.intent
        refreshed = client.post(f"/api/jobs/{resumed.json()['id']}/rebuild")
        final = wait_job(client, refreshed.json()["id"])["result"]
        assert final["quality"]["functional_gaps"] == []
        assert final["quality"]["design_intent"] == planner.intent
        assert len(planner.requests) == 3


def test_converted_room_survives_edit_and_project_transfer(tmp_path):
    planner = Planner(
        [{"room_id": "a", "intended_use": "study", "excluded_furniture": ["sofa"]}],
        [piece("a", "desk", 2, 2), piece("a", "chair", 2, 3), piece("b", "bed", 6, 3)],
    )
    with TestClient(app_for(tmp_path, planner)) as client:
        job = plan_rooms(client, "Use the bedroom as a study without a sofa.")
        data = client.get(job["result"]["layout_url"]).json()
        body = {
            "name": "Moved desk",
            "layout": {k: data[k] for k in Layout.model_fields if k in data},
            "furniture": {"items": data["furniture"], "notes": []},
        }
        body["furniture"]["items"][0]["x"] += 0.1
        edited = client.post(f"/api/jobs/{job['id']}/edit", json=body)
        assert edited.status_code == 201, edited.text
        saved = wait_job(client, edited.json()["id"])
        assert saved["result"]["quality"].get("design_intent") == planner.intent
        package = client.get(f"/api/jobs/{saved['id']}/bundle")
        restored = client.post(
            "/api/projects/import",
            files={"file": ("study.zip", package.content, "application/zip")},
        )
        assert restored.status_code == 201, restored.text
        result = wait_job(client, restored.json()["id"])["result"]
        imported = client.get(result["layout_url"]).json()
        assert imported["room_uses"] == {"a": "study"}
        assert result["quality"]["design_intent"] == planner.intent
        assert imported["rooms"][0]["kind"] == "bedroom"
        assert result["quality"]["functional_gaps"] == []
        body["layout"]["room_uses"] = {}
        reverted = client.post(f"/api/jobs/{saved['id']}/edit", json=body)
        assert reverted.status_code == 201, reverted.text
        final = wait_job(client, reverted.json()["id"])["result"]
        assert not client.get(final["layout_url"]).json().get("room_uses")
        assert any(gap["room_id"] == "a" and "bed" in gap["kinds"]
                   for gap in final["quality"]["functional_gaps"])
        assert len(planner.requests) == 1


def test_placement_constraint_still_allows_bed_completion(tmp_path):
    planner = Planner([], [piece("b", "bed", 6, 3)], [piece("a", "bed", 2, 4)])
    with TestClient(app_for(tmp_path, planner)) as client:
        job = plan_rooms(client, "No beds near the door.")
        assert job["result"]["delivery_status"] == "ready"
        assert len(planner.requests) == 2
        gaps = planner.requests[-1]["payload"]["missing_functions"]
        assert [(gap["room_id"], gap["kinds"]) for gap in gaps] == [("a", ["bed"])]


def test_resume_uses_current_room_exclusions(tmp_path):
    planner = Planner(
        [{"room_id": "a", "intended_use": "bedroom", "excluded_furniture": ["bed"]}],
        [piece("a", "desk", 2, 2)],
    )
    app = app_for(tmp_path, planner)
    with TestClient(app) as client:
        job = plan_rooms(client, "主卧不要床")
        planner.additions = [piece("b", "bed", 6, 3)]
        resumed = client.post(f"/api/jobs/{job['id']}/rebuild?replan=true")
        result = wait_job(client, resumed.json()["id"])["result"]
        assert result["delivery_status"] == "ready"
        assert result["quality"]["functional_gaps"] == []
        assert planner.requests[-1]["payload"]["design_intent"]["rooms"][0]["excluded_furniture"] == ["bed"]
        assert [
            (item["room_id"], item["kind"])
            for item in client.get(result["layout_url"]).json()["furniture"]
        ] == [
            ("a", "desk"),
            ("b", "bed"),
        ]
