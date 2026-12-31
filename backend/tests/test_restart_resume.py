import asyncio
import json
import sqlite3
import time
from dataclasses import replace

import pytest
from fastapi.testclient import TestClient

from backend.app.config import Settings
from backend.app.consistency import structure_hash
from backend.app.main import create_app
from backend.app.store import Store
from backend.tests.test_structure_review import payload, pending
from backend.tests.test_workflow import FakeCodex, create_job, fake_builder, wait_job


@pytest.mark.asyncio
async def test_job_and_event_replay_by_stage_code(tmp_path):
    store = Store(tmp_path / "jobs.db")
    await store.initialize()
    layout = {
        "outline": [], "walls": [], "openings": [],
        "rooms": [{"id": key, "name": "客厅", "kind": "living", "polygon": []}
                  for key in ("first", "second")],
    }
    digest = structure_hash(layout)
    result = {"layout": layout, "confirmation": {"structure_hash": digest}}
    with sqlite3.connect(store.path) as db:
        for status in ("queued", "running", "awaiting_review", "failed", "cancelled", "succeeded"):
            db.execute("INSERT INTO jobs VALUES(?,?,?,?,?,?,?,?,?,?)",
                       (status, "客厅", "{}", status, "build_model", 82,
                        json.dumps(result), None, "created", "revision"))
        for payload in ({"stage": "构建三维模型", "stage_code": "build_model", "result": result},
                        {"stage": "旧工作流", "result_ref": 1}):
            db.execute("INSERT INTO events(job_id,payload,created_at) VALUES(?,?,?)",
                       ("running", json.dumps(payload), "created"))

    assert len(await store.list()) == 6
    page = await store.event_page("running", after=1)
    assert [item["id"] for item in page.items] == [2]
    assert page.items[0]["result"] == result
    assert page.items[0]["stage"] == "旧工作流"
    assert "stage_code" not in page.items[0]
    compact = await store.event_page("running", compact=True)
    assert compact.job["stage"] == "构建三维模型"
    assert compact.job["stage_code"] == compact.items[0]["stage_code"] == "build_model"
    assert all("result" not in item for item in compact.items)
    assert structure_hash(compact.job["result"]["layout"]) == digest
    assert await store.events("running", recent=True) == compact.items
    assert set(await store.recover()) == {"running", "queued"}
    assert await store.continue_job("cancelled", "revision")
    assert not await store.continue_job("cancelled", "revision")
    review = {"recognition_review": {"message": "请确认"}}
    assert await store.open_recognition_review("failed", "revision", review)
    assert not await store.open_recognition_review("failed", "revision", review)
    assert (await store.get("cancelled"))["result"] == result
    for job_id, code in (("running", "recovered"), ("cancelled", "resume_pending"),
                         ("failed", "review_recognition")):
        assert (await store.get(job_id))["stage_code"] == code
        assert (await store.events(job_id))[-1]["stage_code"] == code


class InterruptedCodex(FakeCodex):
    def __init__(self, stage):
        super().__init__()
        self.stage = stage
        self.entered = False

    async def generate(self, **kwargs):
        if kwargs["schema"]["title"] == self.stage:
            self.entered = True
            await asyncio.sleep(60)
        return await super().generate(**kwargs)


def wait_entered(codex):
    for _ in range(200):
        if codex.entered:
            return
        time.sleep(0.025)
    raise AssertionError("未进入模拟中断阶段")


def app(settings, codex):
    return create_app(settings, client=codex, model_builder=fake_builder)


def test_restart_resumes_review_without_repeating_recognition_or_confirming_user(tmp_path):
    settings = replace(Settings(), data_dir=tmp_path, ai_cache_enabled=False)
    first = InterruptedCodex("LayoutReviewPatch")
    with TestClient(app(settings, first)) as client:
        job = create_job(client)
        wait_entered(first)
    resumed = FakeCodex()
    with TestClient(app(settings, resumed)) as client:
        final = pending(client, job["id"])
        assert final["status"] == "awaiting_review"
        assert [call["schema"]["title"] for call in resumed.calls] == ["LayoutReviewPatch"]
        assert client.get(f"/api/jobs/{job['id']}/artifacts/model.glb").status_code == 409
        assert len(client.get("/api/jobs").json()["items"]) == 1


def test_restart_after_confirmation_resumes_furniture_without_losing_manual_changes(tmp_path):
    settings = replace(Settings(), data_dir=tmp_path, ai_cache_enabled=False)
    first = InterruptedCodex("Furnishing")
    with TestClient(app(settings, first)) as client:
        job = pending(client, create_job(client)["id"])
        confirmation = payload(client, job)
        confirmation["layout"]["openings"][0]["width"] = 1.05
        assert client.post(f"/api/jobs/{job['id']}/confirm-structure", json=confirmation).status_code == 200
        wait_entered(first)
    resumed = FakeCodex()
    with TestClient(app(settings, resumed)) as client:
        final = wait_job(client, job["id"])
        assert final["status"] == "succeeded", final
        assert [call["schema"]["title"] for call in resumed.calls] == ["Furnishing"]
        assert final["result"]["consistency"]["source_reviewed"]
        doc = client.get(final["result"]["layout_url"]).json()
        assert doc["openings"][0]["width"] == 1.05


@pytest.mark.parametrize("changed_source", [False, True])
def test_resume_at_initial_confirmed_input(tmp_path, changed_source):
    settings = replace(Settings(), data_dir=tmp_path, ai_cache_enabled=False)
    first = InterruptedCodex("Furnishing")
    with TestClient(app(settings, first)) as client:
        job = pending(client, create_job(client)["id"])
        confirmation = payload(client, job)
        confirmation["layout"]["openings"][0]["width"] = 1.05
        response = client.post(f"/api/jobs/{job['id']}/confirm-structure", json=confirmation)
        assert response.status_code == 200
        wait_entered(first)

    # Reproduce a stop between the initial input checkpoint and the first node
    # without relying on the relative timing of two HTTP requests.
    thread = job["id"] + ":confirmed"
    with sqlite3.connect(tmp_path / "graph.sqlite3") as db:
        db.execute("DELETE FROM writes WHERE thread_id=?", (thread,))
        db.execute(
            "DELETE FROM checkpoints WHERE thread_id=? AND parent_checkpoint_id IS NOT NULL",
            (thread,),
        )
        remaining = db.execute("SELECT metadata FROM checkpoints WHERE thread_id=?", (thread,)).fetchall()
        assert len(remaining) == 1 and json.loads(remaining[0][0])["source"] == "input"
    if changed_source:
        (settings.workspace(job["id"]) / "source.png").write_bytes(b"changed")
    resumed = FakeCodex()
    with TestClient(app(settings, resumed)) as client:
        final = wait_job(client, job["id"])
        if changed_source:
            assert final["status"] == "failed" and "恢复记录" in final["error"]
            assert not resumed.calls
        else:
            assert final["status"] == "succeeded", final
            assert [call["schema"]["title"] for call in resumed.calls] == ["Furnishing"]
            assert client.get(final["result"]["layout_url"]).json()["openings"][0]["width"] == 1.05


def test_restart_rejects_changed_source_instead_of_reusing_checkpoint(tmp_path):
    settings = replace(Settings(), data_dir=tmp_path, ai_cache_enabled=False)
    first = InterruptedCodex("LayoutReviewPatch")
    with TestClient(app(settings, first)) as client:
        job = create_job(client)
        wait_entered(first)
    (settings.workspace(job["id"]) / "source.png").write_bytes(b"modified-source")
    resumed = FakeCodex()
    with TestClient(app(settings, resumed)) as client:
        final = wait_job(client, job["id"])
        assert final["status"] == "failed"
        assert "恢复记录" in final["error"]
        assert not resumed.calls


def test_crash_between_checkpoint_and_final_status_does_not_repeat_ai(tmp_path):
    settings = replace(Settings(), data_dir=tmp_path, ai_cache_enabled=False)
    with TestClient(app(settings, FakeCodex())) as client:
        job = wait_job(client, create_job(client)["id"])
        assert job["status"] == "succeeded"
    # Simulate the DB status not being written after a completed graph checkpoint.
    with sqlite3.connect(settings.db_path) as db:
        db.execute("UPDATE jobs SET status='running',progress=99 WHERE id=?", (job["id"],))
    resumed = FakeCodex(malformed=True)
    with TestClient(app(settings, resumed)) as client:
        final = wait_job(client, job["id"])
        assert final["status"] == "succeeded", final
        assert final["result"]["consistency"]["source_reviewed"]
        assert not resumed.calls


def test_checkpoint_cannot_restore_success_when_model_file_has_disappeared(tmp_path):
    settings = replace(Settings(), data_dir=tmp_path)
    with TestClient(app(settings, FakeCodex())) as client:
        job = wait_job(client, create_job(client)["id"])
    with sqlite3.connect(settings.db_path) as db:
        db.execute("UPDATE jobs SET status='running',progress=99 WHERE id=?", (job["id"],))
    (settings.workspace(job["id"]) / "model.glb").unlink()
    with TestClient(app(settings, FakeCodex())) as client:
        final = wait_job(client, job["id"])
        assert final["status"] == "failed"
        assert "模型文件缺失" in final["error"]


@pytest.mark.asyncio
async def test_job_stage_code_is_persisted_and_displayed_consistently(tmp_path):
    store = Store(tmp_path / "jobs.db")
    await store.initialize()
    await store.create("job", "Custom", {})
    with pytest.raises(ValueError):
        await store.update("job", stage_code="排队中")
    with pytest.raises(ValueError):
        await store.update("job", status="finished")
    await store.update("job", stage_code="build_model")
    await store.update("job", progress=85)
    with sqlite3.connect(store.path) as db:
        assert db.execute("SELECT stage FROM jobs").fetchone()[0] == "build_model"
    job = await store.get("job")
    assert job["stage_code"] == "build_model"
    events = await store.events("job")
    assert [event["stage_code"] for event in events] == ["queued", "build_model", "build_model"]
    for event in events[1:]:
        assert "message" not in event and "stage" not in event
        assert event["stage_code"] == job["stage_code"]



@pytest.mark.asyncio
async def test_localized_events_survive_compact_history_and_reload(tmp_path):
    store = Store(tmp_path / "jobs.db")
    await store.initialize()
    with pytest.raises(ValueError):
        await store.create("invalid", "Broken", {}, message_code="unknown")
    assert await store.get("invalid") is None
    await store.create("job", "My home", {})
    await store.update(
        "job", message_code="wallSegments", params={"count": 7}, agent_code="sourceAgent",
    )
    with pytest.raises(ValueError):
        await store.update("job", message_code="wallSegments")
    await store.update(
        "job", message_code="reviewCorrecting", params={"hint": "warnings_overflow", "count": 0}
    )
    await store.update("job", message_code="reviewKept", params={"hint": "opening_change_invalid"})
    for invalid in [
        {"params": {"hint": "opening_change_invalid"}},
        {"message_code": "reviewKept"},
        {"message_code": "reviewKept", "params": {"hint": "unknown"}},
        {"message_code": "reviewKept", "params": {"hint": "warnings_overflow"}},
        {"message_code": "reviewKept", "params": {"hint": "opening_change_invalid", "count": 1}},
        {"message_code": "uploaded", "params": {"hint": "opening_change_invalid"}},
        {"message_code": "wallSegments", "params": {"count": -1}},
    ]:
        with pytest.raises(ValueError):
            await store.update("job", **invalid)
    history = await Store(store.path).events("job", recent=True)
    assert [item["code"] for item in history] == [
        "events.uploaded", "events.wallSegments", "events.reviewCorrecting", "events.reviewKept"
    ]
    assert history[1]["params"] == {"count": 7}
    assert history[1]["agent_code"] == "sourceAgent"
    assert history[2]["params"] == {"hint": "warnings_overflow", "count": 0}
    assert history[3]["params"] == {"hint": "opening_change_invalid"}
    assert all("message" not in event and "stage" not in event for event in history)


@pytest.mark.asyncio
async def test_parallel_diagnostics_use_task_language_and_replay_with_codes(tmp_path):
    from backend.app.public_errors import diagnostic, diagnostic_language
    from backend.app.workflows.runner import JobRunner

    store = Store(tmp_path / "diagnostics.db")
    await store.initialize()

    class FailedBuild:
        async def ainvoke(self, state, config):
            await asyncio.sleep(0)
            await store.update(
                state["job_id"],
                message=diagnostic(
                    "continueRecognition", reason=diagnostic("lensInvalid", version="1.2.3")
                ),
            )
            raise ValueError(diagnostic("opening_wall_missing", wall="w-1"))

    runner = JobRunner(FailedBuild(), store, concurrency=2)
    for lang in ("en", "zh"):
        await store.create(lang, lang, {"output_language": lang})
    await asyncio.gather(runner._run("en"), runner._run("zh"))
    assert diagnostic_language.get() == "zh"
    for lang, phrase in (("en", "missing wall"), ("zh", "不存在的墙体")):
        job = await store.get(lang)
        assert job["status"] == "failed"
        assert phrase in job["error"] and "w-1" in job["error"]
        failure = job["result"]["failure"]
        assert failure["error_code"] == "opening_wall_missing"
        assert failure["error_params"] == {"wall": "w-1"}
        events = await Store(store.path).events(lang, recent=True)
        assert events[-1]["code"] == "errors." + failure["error_code"]
        assert events[-1]["params"] == failure["error_params"]
        assert events[-2]["code"] == "errors.continueRecognition"
        assert events[-2]["params"]["reason"] == {
            "error_code": "lensInvalid", "error_params": {"version": "1.2.3"}
        }
