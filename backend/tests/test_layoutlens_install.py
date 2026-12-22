import hashlib
from concurrent.futures import ThreadPoolExecutor
from unittest.mock import Mock

import httpx
import pytest

from backend.app import layoutlens_install as lens
from backend.app.runtime_downloads import InstallError, trusted_url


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
