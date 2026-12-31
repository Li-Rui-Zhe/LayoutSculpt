import json
from dataclasses import replace

import pytest
from fastapi.testclient import TestClient

from backend.app.config import Settings
from backend.app.consistency import structure_hash
from backend.app.main import create_app
from backend.app.modeling import build_model
from backend.app.quality import prepare_generated_furnishing, furnishing_issues
from backend.app.schemas import Furnishing, Layout, validate_furnishing
from backend.tests.test_workflow import FakeCodex, create_job, fake_builder, furniture_data, layout_data, wait_job


def test_minor_furniture_penetration_is_repaired_locally_without_changing_architecture():
    layout = Layout.model_validate(layout_data())
    original_hash = structure_hash(layout)
    data = furniture_data()
    data["items"][0].update(x=4, y=0.46)
    plan = Furnishing.model_validate(data)
    prepared = prepare_generated_furnishing(plan, layout)
    assert len(prepared.items) == 1
    assert prepared.items[0].y > plan.items[0].y
    assert prepared.items[0].y - plan.items[0].y <= 0.25
    assert not furnishing_issues(prepared, layout)
    assert "已微调" in "；".join(prepared.notes)
    assert plan.items[0].y == 0.46
    assert structure_hash(layout) == original_hash


def test_impossible_piece_is_omitted_with_note_and_other_furniture_survives():
    layout = Layout.model_validate(layout_data())
    data = furniture_data()
    data["items"].append({**data["items"][0], "name": "越界装饰", "kind": "plant", "room_id": "unknown", "x": 30, "y": 30})
    prepared = prepare_generated_furnishing(Furnishing.model_validate(data), layout)
    assert len(prepared.items) == 1
    assert validate_furnishing(prepared, layout) is prepared
    assert "暂未放置越界装饰" in "；".join(prepared.notes)


def test_unusual_dimensions_are_advice_and_valid_coordinates_keep_full_precision():
    layout = Layout.model_validate(layout_data())
    data = furniture_data()
    data["items"][0].update(kind="bed", x=2.123456789, width=0.8, depth=1.7, height=0.3)
    prepared = prepare_generated_furnishing(Furnishing.model_validate(data), layout)
    assert prepared.items[0].x == 2.123456789
    assert prepared.items[0].width == 0.8
    assert "基本使用要求" in "；".join(prepared.notes)


class FurnitureProblemCodex(FakeCodex):
    def __init__(self, problem):
        super().__init__()
        self.problem = problem

    async def generate(self, **kwargs):
        result = await super().generate(**kwargs)
        if kwargs["schema"]["title"] != "Furnishing":
            return result
        if self.problem == "timeout":
            raise TimeoutError("家具规划测试超时")
        if self.problem == "malformed":
            return "{broken JSON"
        data = json.loads(result)
        if self.problem == "minor":
            data["items"][0].update(x=4, y=0.46)
        if self.problem == "unplaceable":
            data["items"][0].update(x=30, y=30)
        return json.dumps(data)


@pytest.mark.parametrize("problem", ["minor", "unplaceable", "timeout", "malformed"])
def test_furniture_issues_do_not_block_confirmed_structure_delivery(tmp_path, problem):
    codex = FurnitureProblemCodex(problem)
    settings = replace(Settings(), data_dir=tmp_path)
    with TestClient(create_app(settings, client=codex, model_builder=fake_builder)) as client:
        final = wait_job(client, create_job(client)["id"])
        assert final["status"] == "succeeded", final
        result = final["result"]
        assert result["consistency"]["source_reviewed"]
        delivered = client.get(result["layout_url"]).json()
        assert structure_hash(delivered) == result["consistency"]["confirmation"]["structure_hash"]
        calls = [call for call in codex.calls if call["schema"]["title"] == "Furnishing"]
        assert len(calls) == (2 if problem in {"malformed", "unplaceable"} else 1)
        if problem == "minor":
            assert result["delivery_status"] == "ready"
            assert not result["delivery_notice"]
            assert len(delivered["furniture"]) == 1
            assert result["warnings_entries"][0]["error_code"] == "furniture_adjusted"
        else:
            assert result["delivery_status"] == "structure_ready"
            assert result["delivery_notice"]
            if problem == "timeout":
                assert result["warnings_entries"][0]["code"] == "events.furnishingTimeout"
            assert not result["quality"]["furnishing_complete"]
            assert not delivered["furniture"]
            assert len(delivered["walls"]) == 4
            assert len(delivered["openings"]) == 1


def test_timeout_rebuild_and_manual_edits_track_remaining_furniture(tmp_path):
    ai = FurnitureProblemCodex("timeout")
    settings = replace(Settings(), data_dir=tmp_path)
    with TestClient(create_app(settings, client=ai, model_builder=fake_builder)) as client:
        first = wait_job(client, create_job(client)["id"])
        calls = len(ai.calls)
        rebuilt = client.post(f"/api/jobs/{first['id']}/rebuild")
        job = wait_job(client, rebuilt.json()["id"])
        assert job["result"]["delivery_notice_code"] == "furnishingTimeout"
        data = client.get(job["result"]["layout_url"]).json()
        layout = {key: data[key] for key in Layout.model_fields if key in data}
        layout["walls"][0]["finish"] = "sage"
        assert data["furniture_notes"] == []
        notes = ["保留这段备注"]
        for items in ([], furniture_data()["items"]):
            response = client.post(f"/api/jobs/{job['id']}/edit", json={
                "name": "Edited", "layout": layout, "furniture": {"items": items, "notes": notes},
            })
            assert response.status_code == 201
            job = wait_job(client, response.json()["id"])
            result = job["result"]
            assert result["quality"]["furnishing_complete"] == bool(items)
            assert result["quality"]["pending_furniture"] == ([] if items else ["living"])
            assert result["delivery_status"] == ("ready" if items else "structure_ready")
            assert result["delivery_notice_code"] == (None if items else "furnishingTimeout")
            assert result["warnings"] == (notes if items else [result["delivery_notice"], *notes])
            assert client.get(result["layout_url"]).json()["furniture_notes"] == notes
        assert len(ai.calls) == calls
        assert client.get(first["result"]["layout_url"]).json()["furniture"] == []


def test_retry_empty_plan_keeps_manual_changes_and_does_not_translate_authored_timeout_text(tmp_path):
    ai = FurnitureProblemCodex("timeout")
    settings = replace(Settings(), data_dir=tmp_path)
    with TestClient(create_app(settings, client=ai, model_builder=fake_builder)) as client:
        first = wait_job(client, create_job(client)["id"])
        data = client.get(first["result"]["layout_url"]).json()
        layout = {key: data[key] for key in Layout.model_fields if key in data}
        layout["lights"] = []
        authored = first["result"]["delivery_notice"]
        edit = client.post(f"/api/jobs/{first['id']}/edit", json={
            "name": "Manual", "layout": layout, "furniture": {"items": [], "notes": [authored]},
        })
        current = wait_job(client, edit.json()["id"])
        for problem in ("timeout", "success"):
            ai.problem = problem
            response = client.post(
                f"/api/jobs/{current['id']}/rebuild?replan=true", headers={"Accept-Language": "en"}
            )
            current = wait_job(client, response.json()["id"])
            result = current["result"]
            saved = client.get(result["layout_url"]).json()
            assert not saved["lights"] and saved["furniture_notes"] == [authored]
            assert result["warnings_entries"][-1] == {"message": authored, "source": "furniture"}
            if problem == "timeout":
                assert result["delivery_notice_code"] == "furnishingTimeout"
                assert result["warnings_entries"][0]["source"] == "delivery"
                assert "timed out" in result["delivery_notice"]
            else:
                assert result["delivery_status"] == "ready" and not result["delivery_notice"]
                assert len(saved["furniture"]) == 1 and result["warnings"] == [authored]


def test_furniture_timeout_still_delivers_actual_verified_glb(tmp_path):
    settings = replace(Settings(), data_dir=tmp_path)
    with TestClient(create_app(settings, client=FurnitureProblemCodex("timeout"), model_builder=build_model)) as client:
        final = wait_job(client, create_job(client)["id"], timeout=60)
        assert final["status"] == "succeeded", final
        result = final["result"]
        assert result["delivery_status"] == "structure_ready"
        assert client.get(result["model_url"]).content[:4] == b"glTF"
        assert result["consistency"]["geometry_verified"]
        assert result["consistency"]["outline_verified"]
        assert result["consistency"]["source_reviewed"]
