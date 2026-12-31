import asyncio
import io
import json
import time
from threading import Event
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient
from PIL import Image, PngImagePlugin

from backend.app import interior_image
from backend.tests.test_workflow import FakeCodex, app_for


def test_interior_image_accepts_only_a_local_view_and_prompt(tmp_path, monkeypatch):
    received = []
    release = Event()
    view = io.BytesIO()
    png = io.BytesIO()
    Image.new("RGB", (32, 24), "orange").save(png, format="PNG")
    Image.new("RGB", (20, 12), "orange").save(
        view, format="JPEG", exif=b"Exif\0\0synthetic"
    )
    files = {"view": ("view.jpg", view.getvalue(), "image/jpeg")}

    async def generate(client, prompt, reference):
        with Image.open(io.BytesIO(reference)) as image:
            assert image.size == (20, 12)
            assert "exif" not in image.info
            assert image.getpixel((0, 0)) == pytest.approx((255, 165, 0), abs=2)
        received.append(prompt)
        await asyncio.to_thread(release.wait, 5)
        return png.getvalue()

    monkeypatch.setattr(interior_image, "generate_interior_png", generate)
    app = app_for(tmp_path, FakeCodex())
    connection = app.state.ai_client.connections
    url = "/api/interior-image"
    with TestClient(app, client=("127.0.0.1", 12345)) as client:
        connection.data["default_provider"] = "deepseek"
        assert not received
        assert client.post(url, json={"prompt": "room"}).status_code == 422
        assert client.post(url, data={"prompt": " "}, files=files).status_code == 422
        assert (
            client.post(
                url,
                data={"prompt": "午后", "context": '{"exterior":"custom"}'},
                files=files,
            ).status_code
            == 422
        )
        assert (
            client.post(url, data={"prompt": "x" * 1201}, files=files).status_code
            == 422
        )
        assert (
            client.post(
                url, data={"prompt": "room", "path": "private.png"}, files=files
            ).status_code
            == 422
        )
        assert (
            client.post(
                url,
                data={"prompt": "room"},
                files={"view": ("view.jpg", b"bad", "image/jpeg")},
            ).status_code
            == 422
        )
        assert (
            client.post(
                url,
                data={"prompt": "room"},
                files=files,
                headers={"Origin": "https://other.test"},
            ).status_code
            == 403
        )
        context = {
            "roomName": "客厅",
            "framing": "walkthrough",
            "lighting": "sunset",
            "exterior": "custom",
            "exteriorDescription": "窗外有远处的湖岸",
        }
        response = client.post(
            url,
            data={
                "prompt": "",
                "context": json.dumps(
                    {**context, "exteriorDescription": "  窗外有远处的湖岸  "}
                ),
            },
            files=files,
        )
        assert response.status_code == 202
        assert response.headers["cache-control"] == "no-store"
        record = response.json()
        assert record["status"] == "generating"
        assert record["prompt"] == ""
        assert record["context"]["framing"] == "walkthrough"
        assert record["context"]["exteriorDescription"] == "窗外有远处的湖岸"
        assert client.get("/api/interior-images").json()["items"] == [record]
        assert client.post(url, data={"prompt": "room"}, files=files).status_code == 409
        release.set()
        for _ in range(50):
            ready = client.get("/api/interior-images").json()["items"][0]
            if ready["status"] == "ready":
                break
            time.sleep(0.02)
        assert ready["status"] == "ready"
        assert client.get(ready["image_url"]).content == png.getvalue()
        assert client.get(ready["view_url"]).headers["content-type"] == "image/jpeg"
        assert client.get(ready["thumbnail_url"]).status_code == 200
        assert (
            client.get(f"/api/interior-images/{ready['id']}/record.json").status_code
            == 404
        )
        assert (
            client.get("/api/interior-images/not-an-id/result.png").status_code == 404
        )
    with TestClient(app, client=("192.0.2.10", 12345)) as client:
        assert client.post(url, data={"prompt": "room"}, files=files).status_code == 403
        assert client.get("/api/interior-images").status_code == 403
        assert client.get(ready["image_url"]).status_code == 403
    restored = app_for(tmp_path, FakeCodex())
    restored.state.ai_client.connections.data["default_provider"] = "deepseek"
    with TestClient(restored, client=("127.0.0.1", 12345)) as client:
        history = client.get("/api/interior-images").json()
        assert history["items"] == [ready]
        assert history["folder"] == str(tmp_path / "interior_images")
        assert client.get(ready["image_url"]).content == png.getvalue()
    assert [json.loads(brief) for brief in received] == [
        {
            "sourceView": {
                "roomName": "客厅",
                "framing": "walkthrough",
                "lighting": "sunset",
            },
            "visualBrief": "",
            "exteriorBrief": "窗外有远处的湖岸",
        }
    ]


def test_image_brief_distinguishes_explicit_exterior_from_automatic():
    visual = "午后阳光，窗外是树木"
    automatic = json.loads(interior_image.compose_image_brief(visual, {}))
    assert automatic == {"sourceView": {}, "visualBrief": visual}
    selected = json.loads(
        interior_image.compose_image_brief(visual, {"exterior": "city"})
    )
    assert selected["visualBrief"] == visual
    assert "city streetscape" in selected["exteriorBrief"]


def test_panorama_preserves_landmarks_and_requires_equirectangular_input():
    landmark = {"label": "客厅沙发", "x": 75}
    context = interior_image.ImageContext(
        framing="panorama", roomId="living", roomName="主卧", roomKind="study", stylePreset="woodCream",
        landmarks=[landmark], heading=60, pitch=-25
    ).model_dump(exclude_none=True)
    assert context["roomId"] == "living"
    assert context["stylePreset"] == "woodCream"
    assert context["pitch"] == -25
    brief = json.loads(interior_image.compose_image_brief("自然光", context))
    assert brief["furnitureLandmarks"] == [landmark]
    assert brief["sourceView"]["roomKind"] == "study"
    assert brief["sourceView"]["roomName"] == "主卧"
    assert "heading" not in brief["sourceView"]
    assert "pitch" not in brief["sourceView"]
    assert "roomId" not in brief["sourceView"]
    standard = interior_image.ImageContext(
        roomId="living", landmarks=[landmark], heading=60, pitch=-25
    )
    assert standard.roomId is None
    assert standard.landmarks is None and standard.heading is None
    assert standard.pitch is None

    wide, ordinary = io.BytesIO(), io.BytesIO()
    Image.new("RGB", (40, 20)).save(wide, format="JPEG")
    Image.new("RGB", (40, 30)).save(ordinary, format="JPEG")
    with Image.open(
        io.BytesIO(interior_image.normalize_view(wide.getvalue(), panorama=True))
    ) as image:
        assert image.size == (40, 20)
    with pytest.raises(ValueError, match="2:1"):
        interior_image.normalize_view(ordinary.getvalue(), panorama=True)


def post_panorama_batch(
    client, *rooms, prompt="自然光", guides=None, project_id="sample", **context
):
    view = io.BytesIO()
    Image.new("RGB", (40, 20), "white").save(view, format="JPEG")
    multipart = [("prompt", (None, prompt))]
    for name in rooms:
        multipart.extend(
            [
                (
                    "context",
                    (
                        None,
                        json.dumps(
                            {
                                "framing": "panorama",
                                "projectId": project_id,
                                "roomId": name,
                                "roomName": name,
                                "rotation": 25,
                                "exterior": "city",
                                **context,
                            }
                        ),
                    ),
                ),
                ("view", ("view.jpg", view.getvalue(), "image/jpeg")),
            ]
        )
    for guide in guides or []:
        multipart.append(("guide", ("guide.png", guide, "image/png")))
    return client.post("/api/interior-images/batch", files=multipart)


def wait_for_gallery(client, condition):
    for _ in range(120):
        items = client.get("/api/interior-images").json()["items"]
        if condition(items):
            return items
        time.sleep(0.02)
    pytest.fail("gallery did not reach the expected state")


def test_panorama_history_skips_unchanged_scans_and_tracks_updates(tmp_path, monkeypatch):
    png = io.BytesIO()
    Image.new("RGB", (40, 20), "white").save(png, format="PNG")
    release = Event()

    async def generate(client, brief, reference, *, panorama):
        await asyncio.to_thread(release.wait, 5)
        return png.getvalue()

    monkeypatch.setattr(interior_image, "generate_interior_png", generate)
    path = "/api/interior-images"
    with TestClient(app_for(tmp_path, FakeCodex()), client=("127.0.0.1", 1234)) as client:
        initial = client.get(path).json()
        post_panorama_batch(client, "living").raise_for_status()
        current = client.get(path, params={"since": initial["revision"]}).json()
        assert current["items"][0]["status"] == "generating"
        params = {"since": current["revision"]}
        with monkeypatch.context() as patch:
            def unexpected_scan(*args):
                pytest.fail("Unchanged history should not scan files")

            patch.setattr(interior_image.InteriorImageGallery, "list", unexpected_scan)
            assert client.get(path, params=params).json() == {"unchanged": True}
        release.set()
        wait_for_gallery(client, lambda items: items[0]["status"] == "ready")
        ready = client.get(path, params=params).json()
        item = ready["items"][0]
        assert item["status"] == "ready"
        client.post(f"{path}/{item['id']}/archive", json={"archived": True}).raise_for_status()
        archived = client.get(path, params={"since": ready["revision"]}).json()
        assert archived["items"][0]["archived"]
    with TestClient(app_for(tmp_path, FakeCodex()), client=("127.0.0.1", 1234)) as client:
        restored = client.get(path, params={"since": archived["revision"]}).json()
        assert restored["items"] == archived["items"]


def test_batch_matches_preset_across_prompt_changes(tmp_path, monkeypatch):
    png = io.BytesIO()
    Image.new("RGB", (40, 20), "white").save(png, format="PNG")

    async def generate(client, brief, reference, *, panorama):
        return png.getvalue()

    monkeypatch.setattr(interior_image, "generate_interior_png", generate)
    with TestClient(app_for(tmp_path, FakeCodex()), client=("127.0.0.1", 1234)) as client:
        def submit(prompt, **settings):
            response = post_panorama_batch(client, "living", prompt=prompt, **settings)
            response.raise_for_status()
            return response.json()["items"]

        assert submit("旧版原木", stylePreset="woodCream")
        assert not submit("Reworded oak", stylePreset="woodCream")
        assert submit("旧版原木", stylePreset="modernWalnut")
        assert submit("旧版原木", stylePreset="woodCream", exterior="trees")
        assert submit("旧版原木")
        assert not submit("旧版原木")
        assert submit("自定义")
        wait_for_gallery(client, lambda items: all(item["status"] == "ready" for item in items))


def test_batch_deduplicates_by_room_id_and_known_use(tmp_path, monkeypatch):
    gallery = interior_image.InteriorImageGallery(tmp_path)
    png = io.BytesIO()
    Image.new("RGB", (40, 20), "white").save(png, format="PNG")
    common = {"framing": "panorama", "projectId": "sample", "exterior": "city"}
    for context in (
        {"roomName": "卧室"},
        {"roomName": "卧室", "roomId": "a", "roomKind": "bedroom"},
        {"roomName": "旧名称", "roomId": "c"},
    ):
        record = gallery.create("自然光", b"clay", {**common, **context})
        gallery.complete(record["id"], png.getvalue())

    async def generate(client, brief, reference, *, panorama):
        return png.getvalue()

    monkeypatch.setattr(interior_image, "generate_interior_png", generate)
    with TestClient(
        app_for(tmp_path, FakeCodex()), client=("127.0.0.1", 1234)
    ) as client:
        def submit():
            response = post_panorama_batch(
                client, "a", "b", "c", roomName="卧室", roomKind="study"
            )
            assert response.status_code == 202
            return [item["context"]["roomId"] for item in response.json()["items"]]

        assert submit() == ["a", "b", "c"]
        assert submit() == []
        final = wait_for_gallery(
            client, lambda items: all(item["status"] == "ready" for item in items)
        )
        assert len(final) == 6


def test_batch_keeps_room_order_and_continues_after_a_failed_image(
    tmp_path, monkeypatch
):
    calls = []
    blocked = Event()
    png = io.BytesIO()
    Image.new("RGB", (40, 20), "white").save(png, format="PNG")

    async def generate(client, brief, reference, *, panorama):
        assert panorama
        data = json.loads(brief)
        assert "city streetscape" in data["exteriorBrief"]
        name = data["sourceView"]["roomName"]
        calls.append(name)
        if name == "living":
            await asyncio.to_thread(blocked.wait, 3)
            raise TimeoutError
        return png.getvalue()

    monkeypatch.setattr(interior_image, "generate_interior_png", generate)
    with TestClient(
        app_for(tmp_path, FakeCodex()), client=("127.0.0.1", 1234)
    ) as client:
        try:
            assert post_panorama_batch(client, "living", "living").status_code == 422
            response = post_panorama_batch(client, "living", "bedroom", "bath")
            assert response.status_code == 202
            records = response.json()["items"]
            assert [r["status"] for r in records] == ["generating", "queued", "queued"]
            assert {record["context"]["rotation"] for record in records} == {25}
            assert not post_panorama_batch(client, "living", "bedroom").json()["items"]
            batch_id = records[0]["batch_id"]
            assert (
                client.post(
                    f"/api/interior-images/{records[2]['id']}/cancel"
                ).status_code
                == 200
            )
        finally:
            blocked.set()
        final = wait_for_gallery(
            client,
            lambda items: (
                not any(i["status"] in {"generating", "queued"} for i in items)
            ),
        )
        assert {i["context"]["roomId"]: i["status"] for i in final} == {
            "living": "failed",
            "bedroom": "ready",
            "bath": "failed",
        }
        assert calls == ["living", "bedroom"]
        assert (
            client.post(f"/api/interior-images/batches/{batch_id}/cancel").status_code
            == 200
        )
        assert not post_panorama_batch(client, "bedroom").json()["items"]


@pytest.mark.parametrize(
    "failure, attempts", [("HTTP 401", 1), ("ImageGen CLI failed", 2)]
)
def test_batch_pauses_and_resumes_only_unfinished_rooms(
    tmp_path, monkeypatch, failure, attempts
):
    calls = []
    png = io.BytesIO()
    Image.new("RGB", (40, 20), "white").save(png, format="PNG")
    rooms = ["living", "bedroom", "study", "bath", "kitchen", "dining", "entry"]

    async def generate(client, brief, reference, *, panorama):
        calls.append(json.loads(brief)["sourceView"]["roomName"])
        if 1 < len(calls) <= 1 + attempts:
            raise interior_image.CodexError(failure + " private-diagnostic")
        return png.getvalue()

    monkeypatch.setattr(interior_image, "generate_interior_png", generate)
    address = ("127.0.0.1", 1234)
    with TestClient(app_for(tmp_path, FakeCodex()), client=address) as client:
        records = post_panorama_batch(client, *rooms).json()["items"]
        waiting = wait_for_gallery(
            client, lambda items: any(i.get("pause_reason") for i in items)
        )
        assert calls == rooms[: 1 + attempts]
        assert sum(item["status"] == "queued" for item in waiting) == 6
        assert post_panorama_batch(client, "office").status_code == 409
        assert "private-diagnostic" not in client.get("/api/interior-images").text
        assert all(
            "private-diagnostic" not in path.read_text(encoding="utf-8")
            for path in tmp_path.rglob("record.json")
        )

    with TestClient(app_for(tmp_path, FakeCodex()), client=address) as client:
        assert client.get("/api/interior-images").json()["queue_pause"]
        assert calls == rooms[: 1 + attempts]
        for _ in range(2):
            assert client.post("/api/interior-images/queue/resume").status_code == 200
        final = wait_for_gallery(
            client, lambda items: all(i["status"] == "ready" for i in items)
        )
        assert calls == rooms[: 1 + attempts] + rooms[1:]
        assert {i["id"] for i in final} == {i["id"] for i in records}
        assert not client.get("/api/interior-images").json()["queue_pause"]


def test_manual_retry_during_second_failure_does_not_duplicate_a_room(
    tmp_path, monkeypatch
):
    release = Event()
    calls = []
    png = io.BytesIO()
    Image.new("RGB", (40, 20), "white").save(png, format="PNG")

    async def generate(client, brief, reference, *, panorama):
        calls.append(json.loads(brief)["sourceView"]["roomName"])
        if len(calls) == 2:
            await asyncio.to_thread(release.wait, 5)
        if len(calls) <= 2:
            raise interior_image.CodexError("ImageGen CLI failed")
        return png.getvalue()

    monkeypatch.setattr(interior_image, "generate_interior_png", generate)
    with TestClient(
        app_for(tmp_path, FakeCodex()), client=("127.0.0.1", 1234)
    ) as client:
        try:
            post_panorama_batch(client, "living", "study")
            wait_for_gallery(client, lambda _: len(calls) == 2)
            assert len(post_panorama_batch(client, "living").json()["items"]) == 1
        finally:
            release.set()
        wait_for_gallery(
            client, lambda items: any(i.get("pause_reason") for i in items)
        )
        assert client.post("/api/interior-images/queue/resume").status_code == 200
        wait_for_gallery(
            client, lambda items: all(i["status"] in {"failed", "ready"} for i in items)
        )
        assert calls == ["living", "study", "study", "living"]


def test_paused_batch_can_be_cancelled_without_restarting_generation(
    tmp_path, monkeypatch
):
    calls = []

    async def generate(client, brief, reference, *, panorama):
        calls.append(brief)
        raise FileNotFoundError("private-path")

    monkeypatch.setattr(interior_image, "generate_interior_png", generate)
    with TestClient(
        app_for(tmp_path, FakeCodex()), client=("127.0.0.1", 1234)
    ) as client:
        records = post_panorama_batch(client, "living", "bedroom", "study").json()[
            "items"
        ]
        wait_for_gallery(
            client, lambda items: any(i.get("pause_reason") for i in items)
        )
        assert (
            client.post(f"/api/interior-images/{records[0]['id']}/cancel").status_code
            == 200
        )
        assert client.get("/api/interior-images").json()["queue_pause"]
        batch = records[0]["batch_id"]
        assert (
            client.post(f"/api/interior-images/batches/{batch}/cancel").status_code
            == 200
        )
        gallery = client.get("/api/interior-images").json()
        assert not gallery["queue_pause"]
        assert all(
            item["error_code"] == "renderStopped" and "停止排队" in item["error"] for item in gallery["items"]
        )
        assert len(calls) == 1


def test_cli_failure_uses_only_safe_service_errors():
    event = {"type": "turn.failed", "error": {"codexErrorInfo": "usageLimitExceeded"}}
    assert "ai_quota_exceeded" == interior_image.cli_failure(json.dumps(event).encode(), None)
    assert "ai_authentication" == interior_image.cli_failure(b"", b"HTTP 401 private-diagnostic")
    assert not interior_image.cli_failure(
        b'{"type":"item.completed","text":"401"}', b""
    )


def test_stop_project_panorama_preserves_results_and_advances_other_projects(tmp_path, monkeypatch):
    calls = []
    png = io.BytesIO()
    Image.new("RGB", (40, 20), "white").save(png, format="PNG")

    async def generate(client, brief, reference, *, panorama):
        room = json.loads(brief)["sourceView"]["roomName"]
        calls.append(room)
        if room == "bedroom":
            await asyncio.sleep(60)
        return png.getvalue()

    monkeypatch.setattr(interior_image, "generate_interior_png", generate)
    with TestClient(app_for(tmp_path, FakeCodex()), client=("127.0.0.1", 1234)) as client:
        records = post_panorama_batch(client, "living", "bedroom", "bath").json()["items"]
        wait_for_gallery(client, lambda items: any(
            item["id"] == records[1]["id"] and item["status"] == "generating" for item in items
        ))
        post_panorama_batch(client, "study", project_id="a" * 32)
        url = "/api/interior-images/projects/sample/cancel"
        assert client.post(url).status_code == 200
        assert client.post(url).status_code == 200
        final = wait_for_gallery(client, lambda items: all(
            item["status"] in {"ready", "failed"} for item in items
        ))
        by_room = {item["context"]["roomId"]: item for item in final}
        assert by_room["living"]["status"] == by_room["study"]["status"] == "ready"
        assert by_room["bedroom"]["error_code"] == "renderCancelled"
        assert "已取消" in by_room["bedroom"]["error"]
        assert "已停止排队" in by_room["bath"]["error"]
        assert calls == ["living", "bedroom", "study"]


def test_batch_can_stop_waiting_rooms_and_restores_saved_queue(tmp_path, monkeypatch):
    calls = []
    release = asyncio.Event()
    png = io.BytesIO()
    Image.new("RGB", (40, 20), "white").save(png, format="PNG")

    async def generate(client, brief, reference, *, panorama):
        name = json.loads(brief)["sourceView"]["roomName"]
        calls.append(name)
        if name == "living":
            await release.wait()
        return png.getvalue()

    monkeypatch.setattr(interior_image, "generate_interior_png", generate)
    with TestClient(
        app_for(tmp_path, FakeCodex()), client=("127.0.0.1", 1234)
    ) as client:
        records = post_panorama_batch(client, "living", "bedroom").json()["items"]
        stop = post_panorama_batch(client, "bath", "entry").json()["items"]
        assert [i["status"] for i in stop] == ["queued", "queued"]
        assert (
            client.post(
                f"/api/interior-images/batches/{stop[0]['batch_id']}/cancel"
            ).status_code
            == 200
        )
        assert (
            client.get("/api/interior-images").json()["items"][-1]["status"]
            == "generating"
        )
        assert records[1]["status"] == "queued"

    with TestClient(
        app_for(tmp_path, FakeCodex()), client=("127.0.0.1", 1234)
    ) as restarted:
        final = wait_for_gallery(
            restarted, lambda items: any(i["status"] == "ready" for i in items)
        )
    assert {i["context"]["roomId"]: i["status"] for i in final} == {
        "living": "failed",
        "bedroom": "ready",
        "bath": "failed",
        "entry": "failed",
    }
    assert calls == ["living", "bedroom"]


def test_generated_png_uses_thread_directory_and_strips_metadata(tmp_path):
    thread = str(uuid4())
    output = tmp_path / thread
    output.mkdir()
    metadata = PngImagePlugin.PngInfo()
    metadata.add_text("test", "do not return")
    Image.new("RGB", (16, 16), "orange").save(
        output / "generated.png", pnginfo=metadata
    )
    stdout = json.dumps({"type": "thread.started", "thread_id": thread}).encode()

    with Image.open(
        io.BytesIO(interior_image.generated_png(stdout, tmp_path.resolve()))
    ) as image:
        assert image.size == (16, 16)
        assert image.getpixel((0, 0)) == (255, 165, 0)
        assert not image.info

    with pytest.raises(ValueError):
        interior_image.generated_png(
            b'{"type":"thread.started","thread_id":"../private"}', tmp_path
        )


def test_panorama_templates_survive_queue_restart_and_distinguish_styles(
    tmp_path, monkeypatch
):
    def map_png(color, size=(40, 20)):
        output = io.BytesIO()
        Image.new("RGB", size, color).save(output, format="PNG")
        return output.getvalue()

    red, blue = map_png("red"), map_png("blue")
    received = []
    hold = asyncio.Event()

    async def generate(client, brief, reference, *, panorama, guide):
        assert panorama
        request = json.loads(brief)
        with (
            Image.open(io.BytesIO(reference)) as white,
            Image.open(io.BytesIO(guide)) as mask,
        ):
            assert white.size == mask.size
            color = mask.getpixel((0, 0))
        room = request["sourceView"]["roomName"]
        received.append((request["visualBrief"], room, color))
        if room == "living" and len(received) == 1:
            await hold.wait()
        return blue

    monkeypatch.setattr(interior_image, "generate_interior_png", generate)

    def open_client():
        return TestClient(app_for(tmp_path, FakeCodex()), client=("127.0.0.1", 1234))

    with open_client() as client:
        assert (
            post_panorama_batch(client, "living", "bedroom", guides=[red]).status_code
            == 422
        )
        assert (
            post_panorama_batch(
                client, "living", guides=[map_png("red", (20, 10))]
            ).status_code
            == 422
        )
        assert client.get("/api/interior-images").json()["items"] == []
        response = post_panorama_batch(client, "living", "bedroom", guides=[red, blue])
        assert response.status_code == 202
        wait_for_gallery(client, lambda _: bool(received))
    with open_client() as client:
        wait_for_gallery(
            client, lambda items: any(i["status"] == "ready" for i in items)
        )
        assert received == [
            ("自然光", "living", (255, 0, 0)),
            ("自然光", "bedroom", (0, 0, 255)),
        ]
        assert not post_panorama_batch(client, "bedroom", guides=[blue]).json()["items"]
        assert post_panorama_batch(
            client, "bedroom", prompt="胡桃木", guides=[blue]
        ).json()["items"]
        wait_for_gallery(
            client, lambda items: len([i for i in items if i["status"] == "ready"]) == 2
        )
        assert received[-1] == ("胡桃木", "bedroom", (0, 0, 255))

        jpeg = io.BytesIO()
        Image.new("RGB", (40, 20)).save(jpeg, format="JPEG")
        files = {"view": ("view.jpg", jpeg.getvalue()), "guide": ("guide.png", red)}
        assert (
            client.post(
                "/api/interior-image", files=files, data={"prompt": "原木"}
            ).status_code
            == 422
        )
        assert (
            client.post(
                "/api/interior-image",
                files=files,
                data={
                    "prompt": "原木",
                    "context": json.dumps(
                        {"framing": "panorama", "roomName": "单房间"}
                    ),
                },
            ).status_code
            == 202
        )
        wait_for_gallery(
            client, lambda items: len([i for i in items if i["status"] == "ready"]) == 3
        )
        assert received[-1] == ("原木", "单房间", (255, 0, 0))


@pytest.mark.asyncio
@pytest.mark.parametrize("detail", [None, b"furniture crop"])
async def test_codex_edits_white_view_with_aligned_guide(tmp_path, monkeypatch, detail):
    from pathlib import Path
    from types import SimpleNamespace

    thread = str(uuid4())
    output = tmp_path / "generated_images" / thread
    output.mkdir(parents=True)
    Image.new("RGB", (40, 20)).save(output / "result.png")
    references = []

    async def launch(*args, **kwargs):
        files = [Path(args[n + 1]) for n, arg in enumerate(args) if arg == "--image"]
        references.extend(path.read_bytes() for path in files)
        instructions = next(
            arg for arg in args if arg.startswith("developer_instructions=")
        )
        assert f"num_last_images_to_include={3 if detail else 2}" in instructions
        assert "sofa" in instructions

        async def communicate(data):
            assert data == b"test brief"
            return json.dumps(
                {"type": "thread.started", "thread_id": thread}
            ).encode(), None

        return SimpleNamespace(returncode=0, communicate=communicate)

    monkeypatch.setattr(asyncio, "create_subprocess_exec", launch)
    client = SimpleNamespace(
        command="codex", environment=lambda: {"CODEX_HOME": str(tmp_path)}
    )
    result = await interior_image.generate_interior_png(
        client,
        "test brief",
        b"original",
        panorama=True,
        guide=b"map",
        shared_reference=detail,
    )
    assert references == [b"original", b"map"] + ([detail] if detail else [])
    assert Image.open(io.BytesIO(result)).size == (40, 20)


def test_shared_furniture_crop_wraps_and_stays_in_same_home_and_style(tmp_path):
    from backend.app.interior_image_gallery import InteriorImageGallery
    from backend.app.panorama_reference import shared_furniture_reference

    gallery = InteriorImageGallery(tmp_path)
    anchor = {
        "index": 3,
        "kind": "table",
        "room": "dining",
        "span": 30,
        "x": 0,
        "y": 55,
    }
    context = {
        "projectId": "sample",
        "framing": "panorama",
        "roomId": "dining",
        "anchors": [anchor],
    }
    src = gallery.create("walnut", b"clay", context)
    image = Image.new("RGB", (400, 200), "red")
    image.paste((0, 0, 255), (200, 0, 400, 200))
    png = io.BytesIO()
    image.save(png, format="PNG")
    gallery.complete(src["id"], png.getvalue())
    target = {
        "prompt": "walnut",
        "context": {**context, "roomId": "kitchen", "anchors": [{**anchor, "x": 65}]},
    }
    jpeg, position = shared_furniture_reference(gallery, target)
    assert position == {"kind": "table", "x": 65, "y": 55}
    with Image.open(io.BytesIO(jpeg)) as crop:
        assert crop.getpixel((1, 5))[2] > 240
        assert crop.getpixel((crop.width - 2, 5))[0] > 240
    for change in (
        {"projectId": "a" * 32},
        {"exterior": "city"},
        {"roomId": "dining"},
        {"anchors": []},
    ):
        assert (
            shared_furniture_reference(
                gallery, {**target, "context": {**target["context"], **change}}
            )
            is None
        )
    assert shared_furniture_reference(gallery, {**target, "prompt": "cream"}) is None
    gallery.archive(src["id"], True)
    assert shared_furniture_reference(gallery, target) is None
