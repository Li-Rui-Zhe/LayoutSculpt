"""Incompatible inputs must fail before a project is created or replaced."""

import io
import json
import sqlite3
from zipfile import ZipFile

import pytest
from fastapi.testclient import TestClient

from backend.app.data_maintenance import (
    create_snapshot,
    prepare_data,
    restore_snapshot,
    verified_snapshot,
)
from backend.app.data_schema import SCHEMA_VERSION, IncompatibleData
from backend.tests.test_workflow import (
    FakeCodex,
    app_for,
    create_job,
    image_bytes,
    layout_data,
    wait_job,
)


def test_unsupported_packages_are_rejected_before_writes(tmp_path):
    with TestClient(app_for(tmp_path, FakeCodex())) as client:
        for version in (None, 0, True, "1", 1.0, SCHEMA_VERSION + 1):
            data = layout_data()
            if version is not None:
                data["schema_version"] = version
            package = io.BytesIO()
            with ZipFile(package, "w") as archive:
                archive.writestr("layout.json", json.dumps(data))
                archive.writestr("source.png", image_bytes())
            response = client.post(
                "/api/projects/import", files={"file": ("old.zip", package.getvalue())}
            )
            assert response.status_code == 409, response.text
            assert response.json()["error_code"] == "projectIncompatible"
        assert not client.get("/api/jobs").json()["items"]
        assert not list((tmp_path / "jobs").glob("*"))


def test_project_version_and_rejection_on_reopen(tmp_path):
    with TestClient(app_for(tmp_path, FakeCodex())) as client:
        job_id = create_job(client)["id"]
        assert wait_job(client, job_id)["status"] == "succeeded"
        root = tmp_path / "jobs" / job_id
        url = f"/api/jobs/{job_id}"
        for name in (
            "layout.json",
            "structure.json",
            "review-seed.json",
            "rebuild-seed.json",
        ):
            assert (
                json.loads((root / name).read_bytes())["schema_version"]
                == SCHEMA_VERSION
            )
        with ZipFile(io.BytesIO(client.get(url + "/bundle").content)) as archive:
            assert (
                json.loads(archive.read("layout.json"))["schema_version"]
                == SCHEMA_VERSION
            )
        path = root / "layout.json"
        old = json.loads(path.read_bytes())
        del old["schema_version"]
        path.write_text(json.dumps(old), encoding="utf-8")
        for response in (
            client.get(url + "/artifacts/layout.json"),
            client.get(url + "/bundle"),
            client.post(url + "/rebuild"),
            client.post(
                url + "/edit",
                json={
                    "name": "test",
                    "layout": layout_data(),
                    "furniture": {"items": [], "notes": []},
                },
            ),
        ):
            assert response.status_code == 409, response.text
            assert response.json()["error_code"] == "projectIncompatible"
        assert len(client.get("/api/jobs").json()["items"]) == 1


def test_database_and_snapshot_versions(tmp_path):
    with TestClient(app_for(tmp_path, FakeCodex())):
        pass
    path = tmp_path / "studio.sqlite3"
    with sqlite3.connect(path) as db:
        assert db.execute("pragma user_version").fetchone()[0] == SCHEMA_VERSION
    snapshot = create_snapshot(tmp_path)
    verified_snapshot(tmp_path, snapshot)
    verified_snapshot(tmp_path, snapshot)
    manifest = tmp_path / "backups" / snapshot / "manifest.json"
    doc = json.loads(manifest.read_bytes())
    assert doc.pop("schema_version") == SCHEMA_VERSION
    manifest.write_text(json.dumps(doc), encoding="utf-8")
    with pytest.raises(IncompatibleData):
        restore_snapshot(tmp_path, snapshot)
    with TestClient(app_for(tmp_path, FakeCodex())) as client:
        result = client.post(
            "/api/maintenance", json={"action": "restore", "id": snapshot}
        )
        assert result.status_code == 409
        assert result.json()["error_code"] == "backupIncompatible"
    assert not (tmp_path / "maintenance-request.json").exists()


@pytest.mark.parametrize("version", [0, SCHEMA_VERSION + 1])
def test_old_or_future_database_is_never_relabelled(tmp_path, version):
    path = tmp_path / "studio.sqlite3"
    with sqlite3.connect(path) as db:
        db.execute("create table jobs (id text)")
        db.execute(f"pragma user_version={version}")
    original = path.read_bytes()
    with pytest.raises(IncompatibleData):
        prepare_data(tmp_path)
    assert path.read_bytes() == original
    assert not (tmp_path / "data-version.json").exists()
