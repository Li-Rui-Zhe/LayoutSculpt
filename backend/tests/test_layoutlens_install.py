import hashlib
from concurrent.futures import ThreadPoolExecutor
from unittest.mock import Mock

import httpx
import pytest
from fastapi.testclient import TestClient

from backend.app import layoutlens_install as lens
from backend.app.runtime_downloads import InstallError, trusted_url
from backend.tests.test_progressive_generation import upload
from backend.tests.test_workflow import FakeCodex, app_for, wait_job

API = "/api/ai/layoutlens"


@pytest.fixture
def release(tmp_path, monkeypatch):
    body = b"layoutlens"
    monkeypatch.setattr(lens, "SHA256", hashlib.sha256(body).hexdigest())
    monkeypatch.setattr(lens, "SIZE", len(body))
    monkeypatch.setenv("STUDIO_FLOORPLAN_AUTO_INSTALL", "1")
    monkeypatch.setattr(lens, "_ready", lambda _: True)
    handler = Mock(return_value=httpx.Response(200, content=body))
    monkeypatch.setattr(
        lens.Downloads,
        "client",
        lambda _: httpx.AsyncClient(transport=httpx.MockTransport(handler)),
    )
    model, _ = lens.configuration(tmp_path)
    model.parent.mkdir()
    return model, handler


def test_parallel_first_use_and_repair(tmp_path, release):
    model, handler = release
    with ThreadPoolExecutor(2) as pool:
        results = list(pool.map(lens.prepare, [tmp_path, tmp_path]))
    assert all(item[0] == model for item in results)
    assert handler.call_count == 1
    assert str(handler.call_args.args[0].url) == lens.URL
    model.write_bytes(b"othermodel")
    assert lens.prepare(tmp_path)[0] == model
    assert lens.verified(model)
    assert handler.call_count == 2
    assert next(model.parent.glob("*.bak")).read_bytes() == b"othermodel"


@pytest.mark.parametrize("error", ["hash", "oversize", "timeout", "redirect"])
def test_failed_download_preserves_previous_model(tmp_path, release, error):
    model, handler = release
    model.write_bytes(b"previous")
    if error == "timeout":
        handler.side_effect = httpx.ReadTimeout("offline")
    elif error == "redirect":
        handler.return_value = httpx.Response(
            302, headers={"Location": "https://untrusted.example/model"}
        )
    else:
        handler.return_value = httpx.Response(
            200, content=b"x" * (lens.SIZE + (error == "oversize"))
        )
    assert lens.prepare(tmp_path) is None
    assert model.read_bytes() == b"previous"
    assert list(model.parent.iterdir()) == [model]
    assert handler.call_count == 1
    with pytest.raises(InstallError):
        trusted_url(lens.URL)


def test_no_network_for_offline_and_custom_model(tmp_path, release, monkeypatch):
    model, handler = release
    (model.parent / "structure.onnx").touch()
    monkeypatch.setenv("STUDIO_FLOORPLAN_AUTO_INSTALL", "0")
    assert lens.prepare(tmp_path) is None
    model.write_bytes(b"layoutlens")
    assert lens.prepare(tmp_path)[0] == model
    monkeypatch.setenv("STUDIO_FLOORPLAN_AUTO_INSTALL", "1")
    custom = tmp_path / "trained.onnx"
    monkeypatch.setenv("STUDIO_FLOORPLAN_MODEL", str(custom))
    assert lens.prepare(tmp_path) is None
    custom.touch()
    assert lens.prepare(tmp_path)[0] == custom
    handler.assert_not_called()


def test_install_only_managed_environment(tmp_path, release, monkeypatch):
    monkeypatch.setattr(lens, "_ready", lambda _: False)
    install = Mock()
    monkeypatch.setattr(lens, "install_runtime", install)
    _, python = lens.configuration(tmp_path)
    assert lens.prepare(tmp_path)[1] == python
    install.assert_called_once_with(python)
    monkeypatch.setenv("STUDIO_FLOORPLAN_PYTHON", "other")
    assert lens.prepare(tmp_path) is None
    assert install.call_count == 1


def test_network_failure_keeps_job_running_and_allows_retry(tmp_path, release):
    model, handler = release
    handler.side_effect = httpx.ConnectError("private proxy details")
    with TestClient(app_for(tmp_path, FakeCodex())) as client:
        state = client.get(API).json()
        assert state["status"] == "missing"
        assert state["download_url"] == lens.URL
        handler.assert_not_called()

        job_id = upload(client, recognition_mode="precise")
        assert wait_job(client, job_id)["status"] == "succeeded"
        timeline = client.get(f"/api/jobs/{job_id}/timeline?recent=true")
        events = [item for item in timeline.json()["items"] if "layoutlens" in item]
        assert [item["layoutlens"] for item in events] == ["checking", "network"]
        assert events[-1]["code"] == "errors.continueRecognition"
        assert events[-1]["params"]["reason"] == {
            "error_code": "lensNetwork", "error_params": {}
        }
        assert "private proxy details" not in timeline.text
        state = client.post(f"{API}/install").json()
        assert state["status"] == "network"
        assert state["message_code"] == "lensNetwork"
        assert "网络或代理" in state["message"]
        assert "private proxy details" not in state["message"]
        en = client.post(f"{API}/install", headers={"Accept-Language": "en-US"}).json()
        assert en["message_code"] == state["message_code"]
        assert "network or proxy" in en["message"]
        assert "private proxy details" not in en["message"]
        assert not model.exists()

        handler.side_effect = None
        handler.reset_mock()
        assert client.post(f"{API}/install").json()["status"] == "ready"
        assert client.post(f"{API}/install").json()["status"] == "ready"
        assert client.get(API).json()["status"] == "ready"
        assert handler.call_count == 1
        assert lens.verified(model)


def test_manual_import_verifies_before_replacing_and_respects_custom_model(
    tmp_path, release, monkeypatch
):
    model, handler = release
    model.write_bytes(b"previous")
    monkeypatch.setenv("STUDIO_FLOORPLAN_AUTO_INSTALL", "0")
    with TestClient(app_for(tmp_path, FakeCodex())) as client:
        def import_model(data):
            return client.post(f"{API}/import", files={"file": ("LayoutLens.onnx", data)}).json()

        assert client.post(f"{API}/install").json()["status"] == "invalid"
        assert import_model(b"x" * lens.SIZE)["status"] == "invalid"
        assert model.read_bytes() == b"previous"
        assert import_model(b"layoutlens")["status"] == "ready"
        assert next(model.parent.glob("*.bak")).read_bytes() == b"previous"
        assert lens.verified(model)

        custom = tmp_path / "custom.onnx"
        custom.write_bytes(b"custom")
        monkeypatch.setenv("STUDIO_FLOORPLAN_MODEL", str(custom))
        assert client.get(API).json()["download_url"] is None
        assert import_model(b"layoutlens")["status"] == "custom"
        assert custom.read_bytes() == b"custom"
        handler.assert_not_called()


def test_management_reports_busy_during_install(tmp_path, release):
    _, handler = release
    with TestClient(app_for(tmp_path, FakeCodex())) as client, lens._INSTALL_LOCK:
        assert client.get(API).json()["status"] == "busy"
        assert client.post(f"{API}/install").json()["status"] == "busy"
        handler.assert_not_called()


def test_malformed_proxy_reports_network_error(tmp_path, release, monkeypatch):
    def invalid_proxy(_):
        return httpx.AsyncClient(proxy="http://127.0.0.1:bad-port")

    monkeypatch.setattr(lens.Downloads, "client", invalid_proxy)
    with TestClient(app_for(tmp_path, FakeCodex())) as client:
        response = client.post(f"{API}/install")
        assert response.status_code == 200
        assert response.json()["status"] == "network"
        assert "bad-port" not in response.text
