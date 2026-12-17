from types import SimpleNamespace

from fastapi import FastAPI
from fastapi.testclient import TestClient

from backend.app import gaussian_routes
from backend.app.gaussian_refinement import install_gaussian_refinement


def test_single_photo_does_not_require_camera_calibration(tmp_path, monkeypatch):
    monkeypatch.setenv("STUDIO_DATA_DIR", str(tmp_path))
    installed = {"cv2", "scipy", "onnxruntime", "skimage"}
    monkeypatch.setattr(
        gaussian_routes, "find_spec", lambda name: name if name in installed else None
    )
    folder = tmp_path / "furniture-model"
    folder.mkdir()
    for name in ("triplane.onnx", "nerf.onnx"):
        (folder / name).touch()
    assert not gaussian_routes.single_available()
    (folder / "triplane.onnx_data").touch()
    assert gaussian_routes.single_available()
    assert not gaussian_routes.available()
    installed.remove("onnxruntime")
    assert not gaussian_routes.single_available()


def test_text_only_ai_uses_configured_model_and_rejects_unrecognized_strategies():
    app = FastAPI()
    calls = []

    class Client:
        result = '{"strategy":"recess","reason":"细化座面"}'

        async def generate(self, **kwargs):
            calls.append(kwargs)
            return self.result

    client = Client()

    async def resolve(options, require_image):
        assert require_image is False
        return SimpleNamespace(model="deepseek::test", reasoning_effort=None)

    install_gaussian_refinement(app, client, resolve)
    review = {
        "views": 36,
        "registered": 36,
        "points": 41000,
        "feedback": "座垫凹陷",
        "lower_surface_fraction": 0.1,
        "dimensions": [1, 0.75, 0.95],
    }
    with TestClient(app) as web:
        assert (
            web.post("/api/diy/gaussian/refinement", json=review).json()["strategy"]
            == "recess"
        )
        assert calls[0]["image"] is None and calls[0]["model"] == "deepseek::test"
        client.result = '{"strategy":"arbitrary","reason":"x"}'
        assert web.post("/api/diy/gaussian/refinement", json=review).status_code == 502


def test_optional_runtime_does_not_break_default_server(monkeypatch):
    app = FastAPI()
    gaussian_routes.install_gaussian_routes(app)
    monkeypatch.setattr(gaussian_routes, "available", lambda: False)
    frames = [("frames", (f"{i}.png", b"frame", "image/png")) for i in range(8)]
    with TestClient(app) as web:
        assert web.get("/api/diy/gaussian/runtime").json() == {"available": False}
        assert (
            web.post("/api/diy/gaussian/reconstruct", files=frames).status_code == 503
        )
        assert (
            web.post("/api/diy/gaussian/reconstruct", files=frames[:1]).status_code
            == 422
        )
