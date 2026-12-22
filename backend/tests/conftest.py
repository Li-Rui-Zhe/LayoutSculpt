import pytest


@pytest.fixture(autouse=True)
def offline_layoutlens(monkeypatch):
    """Tests only exercise installation with explicit, mocked download sources."""
    monkeypatch.setenv("STUDIO_FLOORPLAN_AUTO_INSTALL", "0")
    for name in ("MODEL", "PYTHON", "DEVICE"):
        monkeypatch.delenv(f"STUDIO_FLOORPLAN_{name}", raising=False)
