"""盘点或清理本项目内过期的隔离浏览器验收目录。"""

import argparse
import os
import shutil
import time
from pathlib import Path
from uuid import UUID

from backend.app.instance_lock import instance_lock

ROOT = Path(__file__).resolve().parents[1]


def candidate_size(folder, cutoff):
    try:
        if str(UUID(folder.name, version=4)) != folder.name:
            return None
    except ValueError:
        return None
    if not folder.is_dir() or folder.resolve() != folder:
        return None
    if not all((folder / name).is_file() for name in ("service.lock", "studio.sqlite3")):
        return None

    size = 0
    pending = [folder]
    while pending:
        path = pending.pop()
        stat = path.lstat()
        if stat.st_mtime >= cutoff or path.is_symlink():
            return None
        if path.is_dir():
            if path.resolve() != path or path.is_mount():
                return None
            pending.extend(path.iterdir())
        elif path.is_file():
            size += stat.st_size
        else:
            return None
    return size


def clean(root, days=7, *, apply=False):
    if days < 1:
        raise ValueError("至少保留 1 天")
    base = root.resolve() / "data" / "prelaunch-tests"
    if not base.is_dir() or base.resolve() != base:
        return 0
    cutoff = time.time() - days * 86400
    total = 0
    for folder in sorted(base.iterdir()):
        try:
            size = candidate_size(folder, cutoff)
            if size is None:
                continue
            if apply:
                # 验收服务独占同一把锁。Windows 要先关闭锁文件才能删除目录。
                with instance_lock(folder):
                    if candidate_size(folder, cutoff) is None:
                        continue
                    if os.name != "nt":
                        shutil.rmtree(folder)
                if os.name == "nt":
                    shutil.rmtree(folder)
        except (OSError, RuntimeError) as error:
            print(f"跳过 {folder.name}  {error}")
            continue
        total += size
        print(f"{folder.name}  {size / 2**20:.2f} MiB")
    return total


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--days", type=int, default=7, help="至少保留天数，默认 7 天")
    parser.add_argument("--apply", action="store_true", help="实际删除，默认只列出候选")
    args = parser.parse_args()
    if args.days < 1:
        parser.error("--days 至少为 1")
    total = clean(ROOT, args.days, apply=args.apply)
    print(f"{'已清理' if args.apply else '预计可清理'} {total / 2**20:.2f} MiB")
