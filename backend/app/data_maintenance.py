"""Offline, verified project snapshots. Call prepare_data under instance_lock."""

import hashlib
import json
import os
import re
import shutil
import sqlite3
import zipfile
from contextlib import closing
from datetime import UTC, datetime
from pathlib import Path
from uuid import uuid4

from .data_schema import (
    SCHEMA_VERSION,
    IncompatibleData,
    check_database,
    require_version,
)
from .interior_image_gallery import InteriorImageGallery
from .project_labels import project_label
from .public_errors import diagnostic

DATA_VERSION = "2027.01.01.1"
SNAPSHOT_FORMAT = 2
PROJECT_NAMES = (
    "studio.sqlite3", "graph.sqlite3", "jobs", "diy", "diy_references",
    "library", "imports", "materials", "material_sources", "material_jobs",
)
DATA_NAMES = PROJECT_NAMES + ("interior_images",)
DATABASE_SIDECARS = tuple(name + suffix for name in ("studio.sqlite3", "graph.sqlite3") for suffix in ("-wal", "-shm"))


def snapshot_names(version):
    if type(version) is not int or version not in (1, SNAPSHOT_FORMAT):
        raise ValueError(diagnostic("backupManifestMissing"))
    return PROJECT_NAMES if version == 1 else DATA_NAMES


def atomic_json(path, value):
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = path.with_suffix(".tmp")
    temporary.write_text(json.dumps(value, ensure_ascii=False, indent=2), encoding="utf-8")
    os.replace(temporary, path)


def read_json(path, default=None):
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except FileNotFoundError:
        return default


def checked(root, path):
    root = root.resolve()
    if path.is_symlink() or (hasattr(path, "is_junction") and path.is_junction()) or not path.resolve().is_relative_to(root) or path.resolve() == root:
        raise ValueError(diagnostic("backupExternalLink"))
    return path


def remove(root, path):
    checked(root, path)
    if path.is_dir():
        shutil.rmtree(path)
    else:
        path.unlink(missing_ok=True)


def files(root):
    if not root.exists():
        return []
    entries = list(root.rglob("*")) if root.is_dir() else [root]
    for path in entries:
        if path.is_symlink() or (hasattr(path, "is_junction") and path.is_junction()):
            raise ValueError(diagnostic("backupLink"))
    return [p for p in entries if p.is_file()]


def digest(path):
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def read_manifest(path):
    value = read_json(path)
    if (
        not isinstance(value, dict)
        or not isinstance(value.get("files"), dict)
        or "studio.sqlite3" not in value["files"]
        or not isinstance(value.get("created_at"), str)
    ):
        raise ValueError(diagnostic("backupManifestMissing"))
    snapshot_names(value.get("format"))
    datetime.fromisoformat(value["created_at"])
    for record in value["files"].values():
        if (
            not isinstance(record, dict)
            or type(record.get("bytes")) is not int
            or record["bytes"] < 0
            or not isinstance(record.get("sha256"), str)
        ):
            raise ValueError(diagnostic("backupIntegrity"))
    return value


def snapshots(root):
    result = []
    for path in (root / "backups").glob("*/manifest.json"):
        if not re.fullmatch(r"[0-9]{8}T[0-9]{6}-[0-9a-f]{8}", path.parent.name):
            continue
        try:
            checked(root, path)
            value = read_manifest(path)
            result.append({"id": path.parent.name, "created_at": value["created_at"],
                           "bytes": sum(v["bytes"] for v in value["files"].values()),
                           "reason": value.get("reason", "manual")})
        except (OSError, ValueError, KeyError, TypeError):
            continue
    return sorted(result, key=lambda value: value["created_at"], reverse=True)


def create_snapshot(root, reason="manual", keep_id=None):
    root = root.resolve()
    check_database(root / "studio.sqlite3")
    source_files = [p for name in DATA_NAMES for p in files(checked(root, root / name))]
    size = sum(p.stat().st_size for p in source_files)
    if shutil.disk_usage(root).free < size + 128 * 1024 * 1024:
        raise ValueError(diagnostic("backupDiskSpace"))
    identifier = datetime.now(UTC).strftime("%Y%m%dT%H%M%S") + "-" + uuid4().hex[:8]
    target = checked(root, root / "backups" / identifier)
    staging = checked(root, root / "backups" / ("pending-" + identifier))
    staging.mkdir(parents=True)
    payload = staging / "data"
    payload.mkdir()
    try:
        for name in DATA_NAMES:
            source, dest = root / name, payload / name
            if not source.exists():
                continue
            if name.endswith(".sqlite3"):
                with closing(sqlite3.connect(source)) as original, closing(sqlite3.connect(dest)) as copy:
                    original.backup(copy)
                    if copy.execute("PRAGMA quick_check").fetchone()[0] != "ok":
                        raise ValueError(diagnostic("backupDatabaseCheck"))
            elif source.is_dir():
                shutil.copytree(source, dest)
        manifest = {"schema_version": SCHEMA_VERSION, "format": SNAPSHOT_FORMAT, "version": DATA_VERSION, "reason": reason,
                    "created_at": datetime.now(UTC).isoformat(),
                    "files": {p.relative_to(payload).as_posix(): {"bytes": p.stat().st_size, "sha256": digest(p)} for p in files(payload)}}
        atomic_json(staging / "manifest.json", manifest)
        os.replace(staging, target)
    except BaseException:
        remove(root, staging)
        raise
    # Only completed backups are eligible; keep the selected restore source.
    for old in snapshots(root)[3:]:
        if old["id"] != keep_id:
            remove(root, root / "backups" / old["id"])
    return identifier


def _verify(root, identifier):
    if not isinstance(identifier, str) or not re.fullmatch(r"[0-9]{8}T[0-9]{6}-[0-9a-f]{8}", identifier):
        raise ValueError(diagnostic("backupInvalidId"))
    source = checked(root, root / "backups" / identifier)
    manifest = read_manifest(checked(source, source / "manifest.json"))
    payload = checked(source, source / "data")
    actual = {p.relative_to(payload).as_posix(): p for p in files(payload)}
    if "studio.sqlite3" not in actual:
        raise ValueError(diagnostic("backupDatabaseMissing"))
    if set(actual) != set(manifest["files"]):
        raise ValueError(diagnostic("backupIncomplete"))
    names = snapshot_names(manifest["format"])
    for name, path in actual.items():
        if Path(name).parts[0] not in names:
            raise ValueError(diagnostic("backupUnsupported"))
        record = manifest["files"][name]
        if path.stat().st_size != record["bytes"] or digest(path) != record["sha256"]:
            raise ValueError(diagnostic("backupIntegrity"))
    require_version(manifest, "backupIncompatible")
    if manifest["format"] != SNAPSHOT_FORMAT:
        raise IncompatibleData("backupIncompatible")
    try:
        check_database(payload / "studio.sqlite3", snapshot=True)
    except IncompatibleData as exc:
        raise IncompatibleData("backupIncompatible") from exc
    return payload, manifest["format"]


def verified_snapshot(root, identifier):
    return _verify(root, identifier)[0]


def export_snapshot(root, identifier, target):
    """Export only the verified snapshot allowlist; never include live credentials."""
    payload = verified_snapshot(root, identifier)
    with zipfile.ZipFile(target, "w", compression=zipfile.ZIP_DEFLATED, compresslevel=1) as archive:
        archive.write(payload.parent / "manifest.json", f"{identifier}/manifest.json")
        for path in files(payload):
            archive.write(path, f"{identifier}/data/{path.relative_to(payload).as_posix()}")
        archive.writestr(project_label("restoreFile"), project_label("restoreGuide"))


def recover_restore(root):
    journal = root / "restore-journal.json"
    state = read_json(journal)
    if not state:
        return
    rollback = checked(root, root / "restore-rollback")
    if not isinstance(state, dict) or not isinstance(state.get("present"), list) or "studio.sqlite3" not in state["present"] or not rollback.is_dir():
        raise ValueError(diagnostic("restoreJournalIncomplete"))
    names = snapshot_names(state.get("format", 1)) + DATABASE_SIDECARS
    if any(name not in names for name in state["present"]):
        raise ValueError(diagnostic("restoreJournalIncomplete"))
    for name in names:
        old, live = rollback / name, checked(root, root / name)
        if old.exists():
            remove(root, live)
            os.replace(old, live)
        elif name not in state["present"]:
            remove(root, live)
    journal.unlink()
    remove(root, rollback)


def restore_snapshot(root, identifier):
    payload, version = _verify(root, identifier)
    names = snapshot_names(version) + DATABASE_SIDECARS
    create_snapshot(root, "before_restore", keep_id=identifier)
    staging = checked(root, root / "restore-staging")
    rollback = checked(root, root / "restore-rollback")
    remove(root, staging)
    remove(root, rollback)
    shutil.copytree(payload, staging)
    # Restoring saved views must not resubmit an old image request on startup.
    gallery = InteriorImageGallery(staging)
    for item in gallery.list(None, queued_only=True):
        if item["status"] == "queued":
            gallery.fail(item, "renderStopped")
    rollback.mkdir()
    atomic_json(root / "restore-journal.json", {"format": version, "present": [n for n in names if (root / n).exists()]})
    try:
        for name in names:
            live = checked(root, root / name)
            if live.exists():
                os.replace(live, rollback / name)
            if (staging / name).exists():
                os.replace(staging / name, live)
        (root / "restore-journal.json").unlink()
    except BaseException:
        recover_restore(root)
        raise
    finally:
        remove(root, staging)
    remove(root, rollback)


def prepare_data(root):
    """No active server or writer may hold this data directory."""
    root = root.resolve()
    root.mkdir(parents=True, exist_ok=True)
    recover_restore(root)
    check_database(root / "studio.sqlite3")
    marker = root / "data-version.json"
    previous = read_json(marker, {})
    if marker.exists() or (root / "graph.sqlite3").exists():
        require_version(previous, "databaseIncompatible")
    for name in ("restore-staging", "restore-rollback"):
        remove(root, root / name)
    for incomplete in (root / "backups").glob("pending-*"):
        if re.fullmatch(r"pending-[0-9]{8}T[0-9]{6}-[0-9a-f]{8}", incomplete.name):
            remove(root, incomplete)
    pending_path = root / "maintenance-request.json"
    pending = read_json(pending_path, {})
    if pending.get("action") == "restore":
        # Consume a one-shot request before replacing data. The journal handles
        # interrupted installs, even if the selected backup later disappears.
        pending_path.unlink()
        restore_snapshot(root, pending.get("id"))
    elif pending.get("action") == "backup" or ((root / "studio.sqlite3").exists() and previous.get("version") != DATA_VERSION):
        create_snapshot(root, "manual" if pending else "before_upgrade")
    atomic_json(marker, {"version": DATA_VERSION, "schema_version": SCHEMA_VERSION})
    pending_path.unlink(missing_ok=True)
