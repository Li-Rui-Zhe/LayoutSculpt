import asyncio
import json
from functools import partial
from io import BytesIO

import pytest
from fastapi import HTTPException
from fastapi.testclient import TestClient
from PIL import Image

from backend.app.glb_limits import validate_glb_budget
from backend.app.instance_lock import instance_lock
from backend.app.main import normalize_image
from backend.app.workflows.tasks import TaskRegistry
from backend.tests.test_workflow import (
    FakeCodex,
    app_for,
    create_job,
    image_bytes,
    wait_job,
)


def test_transparent_plan_uses_white_background():
    image = Image.new("RGBA", (12, 12), (0, 0, 0, 0))
    image.putpixel((3, 3), (0, 0, 0, 255))
    raw = BytesIO()
    image.save(raw, "PNG")
    result = Image.open(BytesIO(normalize_image(raw.getvalue())))
    assert result.getpixel((0, 0)) == (255, 255, 255)
    assert result.getpixel((3, 3)) == (0, 0, 0)


def test_corrupt_metadata_is_isolated_and_invalid_numbers_rejected(tmp_path):
    with TestClient(app_for(tmp_path, FakeCodex())) as client:
        job = wait_job(client, create_job(client)["id"])
        (tmp_path / "jobs" / job["id"] / "rebuild-seed.json").write_text(
            "{broken", encoding="utf-8"
        )
        assert client.get("/api/jobs").json()["items"][0]["record_warning"]
        assert client.get("/api/jobs/changes").status_code == 200
        root = tmp_path / "materials"
        root.mkdir(exist_ok=True)
        (root / ("a" * 64 + ".json")).write_text("{broken", encoding="utf-8")
        listing = client.get("/api/materials/custom")
        assert listing.status_code == 200 and len(listing.json()["unavailable"]) == 1
        response = client.post(
            "/api/drafts/edit:new",
            content='{"revision":0,"document":{"x":NaN}}',
            headers={"Content-Type": "application/json"},
        )
        assert response.status_code == 422 and "无效数值" in response.json()["detail"]


def test_full_queue_discards_only_rejected_upload(tmp_path, monkeypatch):
    app = app_for(tmp_path, FakeCodex())
    with TestClient(app) as client:
        previous = wait_job(client, create_job(client)["id"])
        bundle = client.get(f"/api/jobs/{previous['id']}/bundle")
        assert bundle.status_code == 200
        jobs = tmp_path / "jobs"
        source = jobs / previous["id"] / "source.png"
        before = source.read_bytes()

        async def reject(*args, **kwargs):
            raise HTTPException(429, "生成队列已满")

        monkeypatch.setattr(app.state.store, "create", reject)
        response = client.post(
            "/api/jobs", files={"file": ("plan.png", image_bytes(), "image/png")}
        )
        assert response.status_code == 429
        assert client.post("/api/projects/import", files={"file": ("plan.zip", bundle.content)}).status_code == 429
        assert client.post("/api/projects/sample").status_code == 429
        assert list(jobs.iterdir()) == [source.parent]
        assert source.read_bytes() == before


def test_unreadable_multipart_can_be_retried_with_same_key(tmp_path):
    with TestClient(app_for(tmp_path, FakeCodex())) as client:
        headers = {"Idempotency-Key": "retry-broken-upload-001"}
        broken = client.post(
            "/api/jobs", content=b"incomplete",
            headers={**headers, "Content-Type": "multipart/form-data"},
        )
        assert broken.status_code == 422
        assert broken.json()["error_code"] == "requestUnreadable"
        upload = client.post("/api/jobs", headers=headers, files={"file": ("plan.png", image_bytes())})
        assert upload.status_code == 201
        assert len(client.get("/api/jobs").json()["items"]) == 1


def test_unreadable_custom_material_reports_selection_problem(tmp_path):
    with TestClient(app_for(tmp_path, FakeCodex())) as client:
        root = tmp_path / "materials"
        root.mkdir(exist_ok=True)
        identifier = "a" * 64
        (root / f"{identifier}.png").write_bytes(image_bytes())
        (root / f"{identifier}.json").write_text("{incomplete", encoding="utf-8")
        upload = client.post("/api/jobs", data={"wall_material": f"texture:{identifier}"},
                             files={"file": ("plan.png", image_bytes())})
        assert upload.status_code == 422
        assert upload.json()["error_code"] == "missingTexture"
        assert client.get("/api/jobs").json()["items"] == []


def test_atomic_creation_recovers_after_response_loss(tmp_path):
    app = app_for(tmp_path, FakeCodex())
    with TestClient(app, raise_server_exceptions=False) as client:
        schedule = app.state.runner.schedule

        def crash(*args, **kwargs):
            raise RuntimeError("simulated process boundary after commit")

        app.state.runner.schedule = crash
        headers = {"Idempotency-Key": "atomic-create-request-001"}
        kwargs = {
            "files": {"file": ("plan.png", image_bytes(), "image/png")},
            "data": {"collaboration": "false"},
            "headers": headers,
        }
        assert client.post("/api/jobs", **kwargs).status_code == 500
        original = client.get("/api/jobs").json()["items"]
        assert len(original) == 1
        app.state.runner.schedule = schedule
        recovered = client.post("/api/jobs", **kwargs)
        assert (
            recovered.status_code == 201 and recovered.json()["id"] == original[0]["id"]
        )
        assert len(client.get("/api/jobs").json()["items"]) == 1
        assert wait_job(client, recovered.json()["id"])["status"] == "succeeded"
        changed = {**kwargs, "data": {"collaboration": "true"}}
        assert client.post("/api/jobs", **changed).status_code == 409


def test_request_body_limit_precedes_multipart_parser(tmp_path):
    with TestClient(app_for(tmp_path, FakeCodex())) as client:
        response = client.post(
            "/api/jobs",
            content=b"",
            headers={
                "content-length": str(22 * 1024 * 1024),
                "content-type": "multipart/form-data; boundary=x",
            },
        )
        assert response.status_code == 413
        assert client.get("/api/jobs").json()["items"] == []


def test_single_instance_lock_can_be_reacquired(tmp_path):
    with instance_lock(tmp_path), pytest.raises(RuntimeError, match="Another service"):  # noqa: SIM117 - 锁冲突本身是被测操作
        with instance_lock(tmp_path):
            pass
    with instance_lock(tmp_path):
        pass


def test_glb_budget_rejects_cycles_and_oversized_accessors():
    with pytest.raises(ValueError, match="循环"):
        validate_glb_budget({"nodes": [{"children": [0]}]}, b"", 0)
    with pytest.raises(ValueError, match="几何数据"):
        validate_glb_budget({"accessors": [{"count": 20_000_001}]}, b"", 0)
    with pytest.raises(ValueError, match="多个父级"):
        validate_glb_budget(
            {"nodes": [{"children": [2]}, {"children": [2]}, {}]}, b"", 0
        )


def test_error_boundary_hides_paths_credentials_and_raw_validation(tmp_path):
    from backend.app.public_errors import public_message

    assert "C:" not in public_message("无法连接 C:\\Users\\admin\\private.txt")
    assert "secret" not in public_message("上游错误 Bearer secret")
    app = app_for(tmp_path, FakeCodex())

    @app.get("/api/test-private-error")
    async def error():
        raise HTTPException(503, "上游响应 https://private.example/?key=secret")

    app.router.routes.insert(0, app.router.routes.pop())
    with TestClient(app) as client:
        result = client.get("/api/test-private-error")
        assert result.status_code == 503 and "secret" not in result.text
        response = client.post(
            "/api/materials/generations",
            json={"category": "invalid", "prompt": "私密输入"},
        )
        assert response.status_code == 422 and "私密输入" not in response.text


def test_failed_startup_closes_already_started_workers(tmp_path, monkeypatch):
    app = app_for(tmp_path, FakeCodex())

    async def fail_resume():
        raise RuntimeError("模拟材质队列恢复失败")

    monkeypatch.setattr(app.state.surface_generations, "resume_queued", fail_resume)
    with pytest.raises(RuntimeError, match="模拟材质队列恢复失败"), TestClient(app):
        pytest.fail("启动异常应传给调用方")
    assert app.state.runner.scheduler.closing
    assert app.state.diy.scheduler.closing
    assert app.state.surface_generations.scheduler.closing


def test_history_reads_active_jobs_once_and_batches_parents(tmp_path, monkeypatch):
    from backend.app.api import history

    app = app_for(tmp_path, FakeCodex())
    with TestClient(app) as client:
        store = app.state.store
        observed = []
        statements = []
        original_connect = store.connect
        original_read = history.read_origin

        async def connect():
            db = await original_connect()
            await db.set_trace_callback(statements.append)
            return db

        def read_once(folder):
            observed.append(folder.name)
            return original_read(folder)

        async def seed():
            for i in range(44):
                identifier = f"{i:032x}"
                await store.create(identifier, "历史版本", {})
                if i != 43:
                    await store.update(identifier, status="succeeded")
                if i >= 40:
                    folder = app.state.settings.workspace(identifier)
                    folder.mkdir(parents=True)
                    (folder / "rebuild-seed.json").write_text(
                        json.dumps({"operation": "edit", "parent_id": f"{i-40:032x}"}), encoding="utf-8"
                    )

        client.portal.call(seed)
        monkeypatch.setattr(store, "connect", connect)
        monkeypatch.setattr(history, "read_origin", read_once)
        result = client.get("/api/jobs/page").json()
        assert len(result["items"]) == len(observed) == len(set(observed)) == 44
        parents = [item["parent_id"] for item in result["items"] if item["parent_id"]]
        assert [item["id"] for item in result["items"][-4:]] == parents
        assert sum("FROM jobs WHERE id IN" in query for query in statements) == 1


@pytest.mark.parametrize("relation", ["edit", "reidentify", "recover"])
def test_history_pages_include_ancestors_and_do_not_skip_changes(tmp_path, relation):
    from backend.app.schemas import JobOptions

    app = app_for(tmp_path, FakeCodex())
    with TestClient(app) as client:

        async def seed():
            for i in range(45):
                identifier = f"{i:032x}"
                await app.state.store.create(
                    identifier, f"任务{i}", JobOptions().model_dump()
                )
                await app.state.store.update(identifier, status="succeeded")
            folder = tmp_path / "jobs" / f"{44:032x}"
            folder.mkdir(parents=True)
            (folder / "rebuild-seed.json").write_text(
                json.dumps({"operation": relation, "parent_id": f"{0:032x}"}), encoding="utf-8"
            )

        client.portal.call(seed)
        first = client.get("/api/jobs/page").json()
        assert len(first["items"]) == 41 and any(
            i["id"] == f"{0:032x}" for i in first["items"]
        )
        second = client.get("/api/jobs/page", params={"before": first["before"]}).json()
        assert len(second["items"]) == 5 and second["before"] is None
        assert len({i["id"] for i in first["items"] + second["items"]}) == 45
        client.portal.call(
            app.state.store.create, f"{45:032x}", "新任务", JobOptions().model_dump()
        )
        changed = client.get(
            "/api/jobs/changes", params={"cursor": first["cursor"]}
        ).json()
        assert [i["id"] for i in changed["items"]] == [f"{45:032x}"]


def test_archive_follows_reidentification_and_isolates_unrelated_corruption(tmp_path):
    app = app_for(tmp_path, FakeCodex())
    root, retry, edited, unrelated = [letter * 32 for letter in "abcd"]
    with TestClient(app) as client:
        async def seed():
            for identifier in (root, retry, edited, unrelated):
                await app.state.store.create(identifier, "版本", {})
                if identifier != retry:
                    await app.state.store.update(identifier, status="succeeded")
                app.state.settings.workspace(identifier).mkdir(parents=True, exist_ok=True)

        client.portal.call(seed)
        for identifier, origin in [(retry, {"operation": "reidentify", "parent_id": root}), (edited, {"operation": "edit", "parent_id": retry})]:
            path = app.state.settings.workspace(identifier) / "rebuild-seed.json"
            path.write_text(json.dumps(origin), encoding="utf-8")
        url = f"/api/projects/{root}/archive"
        assert client.post(url, json={"archived": True}).status_code == 409
        assert client.get("/api/project-metadata").json()["items"] == []
        client.portal.call(partial(app.state.store.update, retry, status="succeeded"))
        broken = app.state.settings.workspace(unrelated) / "rebuild-seed.json"
        broken.write_text("{broken", encoding="utf-8")
        assert client.post(url, json={"archived": True}).json()["count"] == 3
        metadata = client.get("/api/project-metadata").json()["items"]
        assert {item["job_id"] for item in metadata if item["archived"]} == {root, retry, edited}
        restore = f"/api/projects/{edited}/archive"
        assert client.post(restore, json={"archived": False}).json()["count"] == 3
        assert not any(item["archived"] for item in client.get("/api/project-metadata").json()["items"])


def test_material_management_archive_preserves_image_and_cleanup_scope(tmp_path):
    import os
    import time

    with TestClient(app_for(tmp_path, FakeCodex())) as client:
        item = client.post(
            "/api/materials/custom", files={"file": ("a.png", image_bytes())}
        ).json()
        assert item["name"] == "我的饰面"
        english = {"Accept-Language": "en"}
        assert client.get("/api/materials/custom", headers=english).json()["items"][0]["name"] == "My finish"
        assert (
            client.post(
                "/api/library/manage",
                json={"id": item["id"], "name": "我的羊毛地毯", "archived": True},
            ).status_code
            == 200
        )
        assert client.get("/api/materials/custom").json()["items"] == []
        archived = client.get("/api/materials/custom?archived=true", headers=english).json()["items"]
        assert archived[0]["name"] == "我的羊毛地毯"
        assert (
            client.get(f"/api/materials/custom/{item['id'][8:]}.png").status_code == 200
        )
        assert (
            client.post(
                "/api/library/manage", json={"id": item["id"], "archived": False}
            ).status_code
            == 200
        )
        assert len(client.get("/api/materials/custom").json()["items"]) == 1
        assert client.post("/api/library/manage", json={"id": item["id"], "archived": True}).is_success
        restored = client.post(
            "/api/materials/custom", files={"file": ("again.png", image_bytes())}
        ).json()
        assert restored["id"] == item["id"]
        assert restored["name"] == "我的羊毛地毯"
        assert client.get("/api/materials/custom").json()["items"] == [restored]
        assert not client.get("/api/materials/custom?archived=true").json()["items"]
        from backend.app.ai_cache import StageCache
        stage_cache = StageCache(tmp_path / "ai-cache")
        stage_cache.write("a" * 64, {})
        stage_cache.write("b" * 64, {})
        cache = stage_cache.path("a" * 64)
        fresh = stage_cache.path("b" * 64)
        expected = cache.stat().st_size + fresh.stat().st_size
        os.utime(cache, (time.time() - 31 * 86400,) * 2)
        assert client.post("/api/maintenance/cache").json()["removed_bytes"] == expected
        assert not fresh.exists() and not cache.exists()
        inventory = client.get("/api/library/manage").json()
        assert len(inventory["items"]) == 1
        assert inventory["items"][0]["kind_code"] == "textures"
        assert inventory["items"][0]["kind"] == "textures"
        groups = {group["code"]: group for group in inventory["usage"]}
        assert groups["ai_cache"]["name"] == "AI 结果缓存"


def test_export_budget_closes_temporary_file_on_rejection(monkeypatch):
    from backend.app import archive_limits

    monkeypatch.setattr(archive_limits, "MAX_UNCOMPRESSED", 20)
    output = BytesIO()
    with (
        pytest.raises(ValueError, match="上限"),
        archive_limits.PortableArchive(output) as archive,
    ):
        archive.writestr("large", b"x" * 21)
    assert output.closed


def test_surface_retry_retains_selected_model_and_effort(tmp_path, monkeypatch):
    from backend.app import surface_ai
    from backend.tests.test_surface_creation import pixels, wait_surface

    requests = []

    async def generate(service, identifier, request):
        requests.append(request)
        if len(requests) == 1:
            raise RuntimeError("private upstream response")
        return pixels(), None

    monkeypatch.setattr(surface_ai, "generate_material", generate)
    with TestClient(app_for(tmp_path, FakeCodex())) as client:
        body = {
            "category": "walls",
            "prompt": "米白色墙面",
            "model": "test-chosen",
            "reasoning_effort": "high",
        }
        first = client.post("/api/materials/generations", json=body).json()
        assert wait_surface(client, first["id"])["status"] == "failed"
        second = client.post(f"/api/materials/generations/{first['id']}/retry")
        assert second.status_code == 202
        assert wait_surface(client, second.json()["id"])["status"] == "succeeded"
        assert (
            requests[1].model == "test-chosen"
            and requests[1].reasoning_effort == "high"
        )
        assert (
            client.post(
                "/api/materials/generations",
                json={**body, "reasoning_effort": "unsupported"},
            ).status_code
            == 422
        )


def test_manual_preview_uses_real_builder(tmp_path, monkeypatch):
    with TestClient(app_for(tmp_path, FakeCodex())) as client:
        job = wait_job(client, create_job(client)["id"])
        document = client.get(job["result"]["layout_url"]).json()
        furniture = document.pop("furniture")
        from backend.app.schemas import Layout

        layout = Layout.model_validate(
            {k: v for k, v in document.items() if k in Layout.model_fields}
        ).model_dump()
        response = client.post(
            f"/api/jobs/{job['id']}/preview",
            json={
                "name": "预览",
                "layout": layout,
                "furniture": {"items": furniture, "notes": []},
            },
        )
        assert response.status_code == 200, response.text
        assert response.content.startswith(b"glTF") and len(response.content) > 1000
        assert response.headers["cache-control"] == "no-store"
        assert response.headers["x-preview-cache"] == "miss"
        async def no_rebuild(*args, **kwargs):
            raise AssertionError("同一草稿不应该再次建模")
        monkeypatch.setattr("backend.app.modeling.build_model", no_rebuild)
        cached = client.post(f"/api/jobs/{job['id']}/preview", json={
            "name": "不同的预览名称", "layout": layout,
            "furniture": {"items": furniture, "notes": []},
        })
        assert cached.headers["x-preview-cache"] == "hit"
        assert cached.content == response.content



def test_review_preview_does_not_confirm_or_call_ai(tmp_path):
    from backend.tests.test_structure_review import payload, pending

    codex = FakeCodex()
    with TestClient(app_for(tmp_path, codex)) as client:
        job = pending(client, create_job(client)["id"])
        layout = payload(client, job)["layout"]
        before = len(codex.calls)
        endpoint = f"/api/jobs/{job['id']}/preview"
        body = {"name": "三维实时设计", "layout": layout, "furniture": {"items": [], "notes": []}}
        response = client.post(endpoint, json=body)
        assert response.status_code == 200, response.text
        assert response.content.startswith(b"glTF")
        unchanged = client.get(f"/api/jobs/{job['id']}").json()
        assert unchanged["status"] == "awaiting_review"
        assert unchanged["result"] == job["result"]
        assert len(codex.calls) == before
        body["layout"]["walls"][0]["height"] = -1
        assert client.post(endpoint, json=body).status_code == 422

@pytest.mark.asyncio
async def test_retry_owns_task_id_before_previous_cleanup_runs():
    registry = TaskRegistry()
    gate = asyncio.Event()

    async def worker(identifier):
        await gate.wait()

    registry.start("same", worker)
    first = registry.tasks["same"]
    registry.start("same", worker)
    assert registry.tasks["same"] is first
    gate.set()
    await asyncio.sleep(0)
    assert first.done()
    gate.clear()
    registry.start("same", worker)
    second = registry.tasks["same"]
    await asyncio.sleep(0)
    assert registry.tasks["same"] is second and second is not first
    await asyncio.gather(registry.cancel("same"), registry.close())
    assert second.cancelled() and not registry.tasks
    registry.start("closed", worker)
    assert not registry.tasks


def test_timeline_compact_stream_and_resume_keep_original_snapshots(tmp_path):
    app = app_for(tmp_path, FakeCodex())
    job_id = "a" * 32
    url = f"/api/jobs/{job_id}"
    initial = {"preview": {"url": "x" * 4096}}
    final = {"title": "完整模型"}

    async def seed():
        store = app.state.store
        await store.create(job_id, "长任务", {})
        await store.update(job_id, status="running", result=initial)
        for i in range(202):
            await store.update(job_id, message=str(i))
        await store.update(job_id, status="succeeded", result=final)
        db = await store.connect()
        try:
            async with db.execute(
                "SELECT COUNT(*), COUNT(DISTINCT json_extract(payload,'$.result_ref')) "
                "FROM events WHERE json_extract(payload,'$.result_ref') IS NOT NULL"
            ) as cursor:
                assert tuple(await cursor.fetchone()) == (202, 1)
        finally:
            await db.close()

    def stream(after):
        response = client.get(
            f"{url}/events?compact=true&after=0", headers={"Last-Event-ID": str(after)}
        )
        assert response.status_code == 200
        return [json.loads(line[6:]) for line in response.text.splitlines() if line.startswith("data: ")]

    with TestClient(app) as client:
        client.portal.call(seed)
        legacy = client.get(f"{url}/timeline?after=105").json()["items"]
        assert legacy[-1]["result"] == final
        assert all(item["result"] == initial for item in legacy[:-1])
        assert all("result_ref" not in item for item in legacy)
        recent = client.get(f"{url}/timeline?recent=true").json()
        assert recent["recent"] is True
        assert recent["items"] == [
            {k: v for k, v in item.items() if k != "result"} for item in legacy
        ]
        pages = stream(0)
        assert [len(page["items"]) for page in pages] == [100, 100, 5]
        assert [item["id"] for page in pages for item in page["items"]] == list(range(1, 206))
        assert pages[0]["job"] is None and pages[1]["job"] is None
        job = client.get(url).json()
        assert pages[2]["job"] == job
        assert stream(200) == pages[2:]
        assert stream(205) == [{"items": [], "job": job}]
        assert client.get(f"{url}/events", headers={"Last-Event-ID": str(2**64)}).status_code == 422
        assert client.get(f"{url}/timeline?after={2**64}").status_code == 422


def test_structured_validation_localizes_without_echoing_private_input(tmp_path):
    from backend.app.public_errors import ApiError, diagnostic
    from backend.app.schemas import Layout
    from backend.tests.test_workflow import layout_data

    app = app_for(tmp_path, FakeCodex())

    @app.post("/api/test-layout")
    async def validate_layout(layout: Layout):
        raise ApiError(422, "planInvalid", detail=ValueError(
            diagnostic("opening_wall_missing", wall="/Users/private/secret")
        ))

    app.router.routes.insert(0, app.router.routes.pop())
    with TestClient(app) as client:
        plan = layout_data()
        private = client.post("/api/test-layout", json=plan)
        assert private.status_code == 422 and "private" not in private.text
        assert private.json()["error_code"] == "planInvalid"
        plan["rooms"].append(plan["rooms"][0])
        for lang, text in (("en-US", "Room IDs must be unique."), ("zh-CN", "房间 ID 必须唯一")):
            result = client.post("/api/test-layout", json=plan, headers={"Accept-Language": lang})
            assert result.status_code == 422
            assert result.json() == {
                "error_code": "duplicate_layout_id",
                "error_params": {"label": {"error_code": "room_label", "error_params": {}}},
                "detail": text,
            }
