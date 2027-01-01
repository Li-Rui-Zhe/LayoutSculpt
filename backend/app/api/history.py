"""任务列表、变更游标与版本关系。"""

import asyncio
from typing import Literal

from pydantic import BaseModel, ConfigDict

from ..public_errors import ApiError, diagnostic, public_message
from ..recognition_checkpoint import has_saved_candidate
from ..recovery import recoverable_recognition
from ..source_provenance import read_origin
from ..store import JOB_STATUSES

JobStatus = Literal[tuple(sorted(JOB_STATUSES))]


class JobResponse(BaseModel):
    """Stable envelope shared by jobs at different stages of generation."""

    model_config = ConfigDict(extra="allow")
    id: str
    name: str
    status: JobStatus
    stage: str
    progress: float
    options: dict
    result: dict | None
    error: str | None
    source_url: str
    parent_id: str | None


def public_job(settings, job):
    origin = read_origin(settings.workspace(job["id"]))
    warning = None
    if origin is None:
        origin = {}
        warning = diagnostic("corruptOrigin")
    return {
        **job,
        "error": public_message(job["error"]) if job.get("error") else None,
        "record_warning": warning,
        "record_warning_code": warning.code if warning else None,
        "source_url": f"/api/jobs/{job['id']}/artifacts/source.png",
        "parent_id": origin.get("parent_id"),
        "operation": origin.get("operation"),
        "can_recover_structure": recoverable_recognition(settings, job) is not None,
        "can_review_recognition": job["status"] == "failed"
        and has_saved_candidate(settings.workspace(job["id"])),
    }


def install_job_pages(app, store, public):
    def render_rows(rows):
        # 读取磁盘上的版本来源、原图和检查点，避免阻塞其他请求。
        return [public(store.decode(row)) for row in rows]

    @app.get("/api/jobs/page")
    async def page(before: str = ""):
        parts = before.split("|", 1) if before else None
        if before and (len(before) > 100 or len(parts) != 2):
            raise ApiError(422, "historyCursor")
        db = await store.connect()
        try:
            await db.execute("BEGIN")
            latest = await (
                await db.execute(
                    "SELECT updated_at,id FROM jobs ORDER BY updated_at DESC,id DESC LIMIT 1"
                )
            ).fetchone()
            cursor = f"{latest[0]}|{latest[1]}" if latest else ""
            query = "SELECT * FROM jobs"
            values = ()
            if parts:
                query += " WHERE (created_at,id)<(?,?)"
                values = tuple(parts)
            rows = await (
                await db.execute(
                    query + " ORDER BY created_at DESC,id DESC LIMIT 41", values
                )
            ).fetchall()
            more = len(rows) > 40
            rows = rows[:40]
            next_before = f"{rows[-1]['created_at']}|{rows[-1]['id']}" if more else None
            unique = {row["id"]: row for row in rows}
            if not before:
                active = await (
                    await db.execute(
                        "SELECT * FROM jobs WHERE status IN ('queued','running','awaiting_review')"
                    )
                ).fetchall()
                unique.update({row["id"]: row for row in active})
            items = []
            pending = list(unique.values())
            visited = set(unique)
            while pending:
                parents = []
                for item in await asyncio.to_thread(render_rows, pending):
                    items.append(item)
                    parent = item["parent_id"]
                    if parent and parent not in visited:
                        visited.add(parent)
                        parents.append(parent)
                pending = []
                for offset in range(0, len(parents), 400):
                    batch = parents[offset : offset + 400]
                    placeholders = ",".join("?" for _ in batch)
                    async with db.execute(
                        f"SELECT * FROM jobs WHERE id IN ({placeholders})", batch
                    ) as ancestors:
                        found = {row["id"]: row for row in await ancestors.fetchall()}
                        pending.extend(found[key] for key in batch if key in found)
            return {
                "items": items,
                "before": next_before,
                "cursor": cursor,
            }
        finally:
            await db.close()

    @app.get("/api/jobs/changes")
    async def changed_jobs(cursor: str = ""):
        parts = cursor.split("|", 1) if cursor else ["", ""]
        if len(parts) != 2 or len(cursor) > 100:
            raise ApiError(422, "jobCursor")
        db = await store.connect()
        try:
            async with db.execute(
                "SELECT * FROM jobs WHERE (updated_at,id)>(?,?) ORDER BY updated_at,id LIMIT 201",
                tuple(parts),
            ) as rows:
                values = await rows.fetchall()
            more = len(values) > 200
            values = values[:200]
            return {
                "items": await asyncio.to_thread(render_rows, values),
                "cursor": f"{values[-1]['updated_at']}|{values[-1]['id']}"
                if values
                else cursor,
                "more": more,
            }
        finally:
            await db.close()

    @app.get("/api/jobs")
    async def jobs():
        jobs = await store.list()
        return {"items": await asyncio.to_thread(list, map(public, jobs))}
