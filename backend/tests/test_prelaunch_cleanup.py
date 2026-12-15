import os
import time
from uuid import uuid4

import pytest

from backend.app.instance_lock import instance_lock
from scripts.clean_prelaunch import clean


def old_run(base):
    folder = base / str(uuid4())
    folder.mkdir(parents=True)
    (folder / "service.lock").write_bytes(b"0")
    (folder / "studio.sqlite3").write_bytes(b"test")
    (folder / "jobs").mkdir()
    old = time.time() - 10 * 86400
    for item in [folder, *folder.iterdir()]:
        os.utime(item, (old, old))
    return folder


def test_cleanup_requires_explicit_apply_and_skips_live_or_recent_runs(tmp_path):
    base = tmp_path / "data" / "prelaunch-tests"
    stale = old_run(base)
    with pytest.raises(ValueError):
        clean(tmp_path, days=0, apply=True)
    assert clean(tmp_path) == 5
    assert stale.is_dir()
    assert clean(tmp_path, days=14, apply=True) == 0

    active = old_run(base)
    recent = old_run(base)
    (recent / "jobs" / "result").touch()
    unrelated = old_run(tmp_path / "data" / "jobs")
    other = old_run(base).rename(base / "manual")
    with instance_lock(active):
        assert clean(tmp_path, apply=True) == 5
    assert not stale.exists()
    for folder in [active, recent, unrelated, other]:
        assert (folder / "studio.sqlite3").read_bytes() == b"test"


def test_cleanup_skips_linked_roots_and_entries(tmp_path):
    outside = old_run(tmp_path / "other")
    base = tmp_path / "data" / "prelaunch-tests"
    base.parent.mkdir()
    try:
        base.symlink_to(outside.parent, target_is_directory=True)
    except OSError:
        pytest.skip("当前平台无法创建符号链接")
    assert clean(tmp_path, apply=True) == 0
    base.unlink()
    folder = old_run(base)
    (base / str(uuid4())).symlink_to(outside, target_is_directory=True)
    (folder / "linked").symlink_to(outside, target_is_directory=True)
    old = time.time() - 10 * 86400
    os.utime(folder, (old, old))
    assert clean(tmp_path, apply=True) == 0
    assert folder.exists() and outside.exists()
