"""Small local data tools; restoration runs exclusively before server startup."""

import asyncio
import shutil
import tempfile
from pathlib import Path
from typing import Literal

from fastapi.responses import FileResponse
from pydantic import BaseModel, ConfigDict, Field
from starlette.background import BackgroundTask

from ..ai_cache import StageCache
from ..data_maintenance import (
    DATA_NAMES,
    atomic_json,
    export_snapshot,
    files,
    read_json,
    snapshots,
    verified_snapshot,
)
from ..data_schema import IncompatibleData
from ..public_errors import ApiError, diagnostic


class MaintenanceRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    action: Literal["backup", "restore", "cancel"]
    id: str | None = Field(default=None, pattern=r"^[0-9Ta-f-]{1,40}$")


def notice(code):
    return {"message_code": code, "message": diagnostic(code)}


def folder_bytes(root):
    total = 0
    for path in files(root):
        try:
            total += path.stat().st_size
        except FileNotFoundError:
            # Live workers publish temporary files and prune cache entries.
            continue
    return total


def install_maintenance_routes(app, settings):
    lock = asyncio.Lock()
    root = settings.data_dir

    @app.get("/api/maintenance/backups/{identifier}/download")
    async def download_backup(identifier: str):
        async with lock:
            selected = next((v for v in snapshots(root) if v["id"] == identifier), None)
            if not selected:
                raise ApiError(404, "backupMissing")
            if shutil.disk_usage(tempfile.gettempdir()).free < selected["bytes"] + 128 * 1024 * 1024:
                raise ApiError(409, "diskFull")
            with tempfile.NamedTemporaryFile(prefix="layoutsculpt-backup-", suffix=".zip", delete=False) as temporary:
                path = Path(temporary.name)
            try:
                # 取消请求时也等打包线程退出，避免 Windows 文件句柄未关闭就清理。
                task = asyncio.create_task(asyncio.to_thread(export_snapshot, root, identifier, path))
                try:
                    await asyncio.shield(task)
                except asyncio.CancelledError:
                    await task
                    raise
            except BaseException as exc:
                path.unlink(missing_ok=True)
                if isinstance(exc, IncompatibleData):
                    raise ApiError(409, exc.code) from exc
                if isinstance(exc, (ValueError, OSError)):
                    raise ApiError(409, "backupFailed", detail=exc) from exc
                raise
            return FileResponse(path, media_type="application/zip", filename=f"LayoutSculpt-backup-{identifier}.zip",
                                background=BackgroundTask(path.unlink, missing_ok=True))

    @app.post("/api/maintenance/cache")
    async def clean_cache():
        async with lock:
            result = await asyncio.to_thread(StageCache(root / "ai-cache").prune, 0)
            return {**result, **notice("cacheCleared")}

    @app.get("/api/maintenance")
    async def status():
        def read():
            return {"backups": snapshots(root),
                    "pending": read_json(root / "maintenance-request.json", {}),
                    "project_bytes": sum(folder_bytes(root / n) for n in DATA_NAMES),
                    "cache_bytes": folder_bytes(root / "ai-cache")}
        return await asyncio.to_thread(read)

    @app.post("/api/maintenance")
    async def schedule(body: MaintenanceRequest):
        async with lock:
            path = root / "maintenance-request.json"
            if body.action == "cancel":
                path.unlink(missing_ok=True)
                return notice("maintenanceCancelled")
            if body.action == "restore":
                backups = await asyncio.to_thread(snapshots, root)
                if body.id not in {v["id"] for v in backups}:
                    raise ApiError(404, "backupUnavailable")
                try:
                    await asyncio.to_thread(verified_snapshot, root, body.id)
                except IncompatibleData as exc:
                    raise ApiError(409, exc.code) from exc
                except (ValueError, OSError) as exc:
                    raise ApiError(409, "backupFailed", detail=exc) from exc
            await asyncio.to_thread(atomic_json, path, body.model_dump())
            return notice("restoreScheduled" if body.action == "restore" else "backupScheduled")
