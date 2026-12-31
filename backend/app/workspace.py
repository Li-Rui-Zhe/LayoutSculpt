"""Workspace persistence and design inspection shared by all editing pages."""

import asyncio
import json
import shutil
from typing import Any, Literal
from uuid import UUID

from fastapi import HTTPException, Request
from pydantic import BaseModel, ConfigDict, Field

from .architecture import structure_issues
from .public_errors import ApiError, message_entry
from .schemas import ManualEditRequest
from .source_provenance import read_origin
from .spatial.constraints import furnishing_issues
from .store import now
from .usability import access_issues


async def register_workspace(store, workspace, job_id, name, options, *, message_code=None):
    try:
        await store.create(job_id, name, options, message_code=message_code)
    except HTTPException as exc:
        # Only the queue limit guarantees no job was committed.
        if exc.status_code == 429:
            await asyncio.to_thread(shutil.rmtree, workspace, ignore_errors=True)
        raise


class DraftWrite(BaseModel):
    model_config = ConfigDict(extra="forbid")
    revision: int = Field(ge=0)
    document: dict[str, Any]


# Drafts can be incomplete. Only authored text and display messages are multilingual.
DRAFT_TEXT_FIELDS = {"name", "title", "edit_group", "scale_note", "warnings", "notes"}


def check_draft_codes(value, field=""):
    """Drafts allow incomplete geometry and free-form labels while editing."""
    if isinstance(value, dict):
        for key, child in value.items():
            if not key.isascii():
                raise ApiError(422, "draftInvalid")
            child_field = field if field in {"room_uses", "roomFloors", "selected"} else key
            check_draft_codes(child, child_field)
    elif isinstance(value, list):
        for child in value:
            check_draft_codes(child, field)
    elif isinstance(value, str) and field not in DRAFT_TEXT_FIELDS and not value.isascii():
        raise ApiError(422, "draftInvalid")


class ProjectMetadata(BaseModel):
    creation_mode: Literal["model", "roam"] | None = None
    model_config = ConfigDict(extra="forbid")
    name: str | None = Field(default=None, min_length=1, max_length=120)
    archived: bool | None = None
    note: str | None = Field(default=None, max_length=1000)


class ArchiveProject(BaseModel):
    model_config = ConfigDict(extra="forbid")
    archived: bool


async def initialize_workspace(store):
    db = await store.connect()
    try:
        await db.executescript("""
            CREATE TABLE IF NOT EXISTS furniture_presets (
                id TEXT PRIMARY KEY, item TEXT NOT NULL, created_at TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS workspace_drafts (
                key TEXT PRIMARY KEY, document TEXT NOT NULL,
                revision INTEGER NOT NULL, updated_at TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS project_metadata (
                job_id TEXT PRIMARY KEY REFERENCES jobs(id),
                archived INTEGER NOT NULL DEFAULT 0, note TEXT NOT NULL DEFAULT ''
            );
        """)
        await db.commit()
    finally:
        await db.close()


def install_workspace_routes(app, store, settings=None, library=None):
    import hashlib
    from time import perf_counter

    from .preview_cache import PreviewCache
    if library is not None:
        from .furniture_presets import install_furniture_presets
        install_furniture_presets(app, store, library)

    preview_limit = asyncio.Semaphore(1)
    preview_cache = PreviewCache()

    @app.post("/api/jobs/{job_id}/preview")
    async def preview(job_id: UUID, body: ManualEditRequest, request: Request):
        if settings is None:
            raise ApiError(503, "previewDisabled")
        job = await store.get(job_id.hex)
        if not job or job["status"] not in {"succeeded", "awaiting_review"}:
            raise ApiError(409, "chooseGenerated")
        if library is not None:
            body.furniture = await library.resolve_furnishing(body.furniture)
        from pathlib import Path
        from tempfile import TemporaryDirectory

        from fastapi.responses import Response

        from .disconnect import while_connected
        from .modeling import build_model

        started = perf_counter()
        timings = {"queue": 0.0, "build": 0.0}
        document = {
            **body.layout.model_dump(),
            "furniture": body.furniture.model_dump()["items"],
            "style": (
                (job.get("result") or {}).get("render_style")
                or job["options"].get("render_style")
                or "natural"
            )
            if job["options"].get("style") == "custom"
            else job["options"].get("style", "natural"),
            "furniture_mode": job["options"].get("furniture_mode", "library"),
        }
        key = hashlib.sha256(json.dumps({
            "job": job_id.hex,
            "document": document,
            "catalog": settings.furniture_catalog.stat().st_mtime_ns,
        }, sort_keys=True, ensure_ascii=False).encode()).hexdigest()

        async def build():
            with TemporaryDirectory(prefix="layout-preview-") as folder:
                await build_model(settings, Path(folder), body.layout, body.furniture, document["style"], document["furniture_mode"])
                return (Path(folder) / "model.glb").read_bytes()

        async def bounded_build():
            queued = perf_counter()
            async with asyncio.timeout(settings.model_timeout), preview_limit:
                timings["queue"] = (perf_counter() - queued) * 1000
                # 等待其他请求时，同一份草稿可能已完成构建。
                cached = preview_cache.get(key)
                if cached is not None:
                    return cached, "hit"
                building = perf_counter()
                result = await build()
                timings["build"] = (perf_counter() - building) * 1000
                preview_cache.put(key, result)
                return result, "miss"
        try:
            result = preview_cache.get(key)
            cache_status = "hit"
            if result is None:
                result, cache_status = await while_connected(request, bounded_build())
        except TimeoutError as exc:
            raise ApiError(504, "previewTimeout") from exc
        return Response(result, media_type="model/gltf-binary", headers={
            "Cache-Control": "no-store",
            "X-Preview-Cache": cache_status,
            "Server-Timing": f"preview;dur={(perf_counter() - started) * 1000:.1f}, queue;dur={timings['queue']:.1f}, build;dur={timings['build']:.1f}",
        })

    def draft_key(key):
        import re

        if not re.fullmatch(
            r"(?:edit|structure|studio|diy|library):(?:[a-f0-9]{32}|new|sample)", key
        ):
            raise ApiError(422, "draftInvalid")
        return key

    @app.get("/api/drafts/{key}")
    async def read_draft(key: str):
        key = draft_key(key)
        db = await store.connect()
        try:
            async with db.execute(
                "SELECT * FROM workspace_drafts WHERE key=?", (key,)
            ) as cursor:
                row = await cursor.fetchone()
            return (
                {**dict(row), "document": json.loads(row["document"])}
                if row
                else {"key": key, "document": None, "revision": 0, "updated_at": None}
            )
        finally:
            await db.close()

    @app.post("/api/drafts/{key}")
    async def save_draft(key: str, body: DraftWrite):
        key = draft_key(key)
        try:
            encoded = json.dumps(
                body.document, ensure_ascii=False, allow_nan=False, sort_keys=True
            )
        except (ValueError, TypeError) as exc:
            raise ApiError(422, "draftValues") from exc
        if len(encoded.encode("utf-8")) > 2 * 1024 * 1024:
            raise ApiError(413, "draftLimit")
        check_draft_codes(body.document)
        db = await store.connect()
        try:
            await db.execute("BEGIN IMMEDIATE")
            async with db.execute(
                "SELECT revision,document,updated_at FROM workspace_drafts WHERE key=?",
                (key,),
            ) as cursor:
                row = await cursor.fetchone()
            if row and json.loads(row[1]) == body.document:
                return {"revision": row[0], "updated_at": row[2]}
            if (row[0] if row else 0) != body.revision:
                raise ApiError(409, "draftConflict")
            updated = now()
            await db.execute(
                "INSERT OR REPLACE INTO workspace_drafts VALUES(?,?,?,?)",
                (key, encoded, body.revision + 1, updated),
            )
            await db.commit()
            return {"revision": body.revision + 1, "updated_at": updated}
        finally:
            await db.close()

    @app.post("/api/design/check")
    async def check_design(body: ManualEditRequest):
        # Same checks used by the modeling workflow. Warnings never masquerade
        # as proof that a design is safe or matches the source drawing.
        return await asyncio.to_thread(design_report, body)

    def design_report(body):
        issues = access_issues(body.furniture, body.layout)
        for category, warnings in (
            ("furniture", furnishing_issues(body.furniture, body.layout)),
            ("structure", structure_issues(body.layout)),
        ):
            issues.extend(
                {"severity": "warning", "text": text, "category": category}
                for text in warnings
            )
        return {
            "issues": [{**issue, **message_entry(issue["text"])} for issue in issues],
            "checked_at": now(),
        }

    @app.post("/api/jobs/{job_id}/metadata")
    async def update_metadata(job_id: UUID, body: ProjectMetadata):
        if body.name is not None and not body.name.strip():
            raise ApiError(422, "nameRequired")
        db = await store.connect()
        try:
            await db.execute("BEGIN IMMEDIATE")
            cursor = await db.execute("SELECT status FROM jobs WHERE id=?", (job_id.hex,))
            job = await cursor.fetchone()
            if not job:
                raise ApiError(404, "projectMissing")
            if body.archived and job["status"] in {"running", "queued", "awaiting_review"}:
                raise ApiError(409, "archivePending")
            await db.execute(
                "INSERT OR IGNORE INTO project_metadata(job_id) VALUES(?)",
                (job_id.hex,),
            )
            if body.name is not None:
                await db.execute(
                    "UPDATE jobs SET name=?,updated_at=? WHERE id=?",
                    (body.name.strip(), now(), job_id.hex),
                )
            if body.creation_mode is not None:
                await db.execute(
                    "UPDATE jobs SET options=json_set(options,'$.creation_mode',?),updated_at=? WHERE id=?",
                    (body.creation_mode, now(), job_id.hex),
                )
            if body.archived is not None:
                await db.execute(
                    "UPDATE project_metadata SET archived=? WHERE job_id=?",
                    (int(body.archived), job_id.hex),
                )
            if body.note is not None:
                await db.execute(
                    "UPDATE project_metadata SET note=? WHERE job_id=?",
                    (body.note, job_id.hex),
                )
            await db.commit()
            return {"ok": True}
        finally:
            await db.close()

    @app.get("/api/project-metadata")
    async def metadata():
        db = await store.connect()
        try:
            async with db.execute("SELECT * FROM project_metadata") as cursor:
                return {"items": [dict(row) for row in await cursor.fetchall()]}
        finally:
            await db.close()

    @app.post("/api/projects/{project_id}/archive")
    async def archive_project(project_id: UUID, body: ArchiveProject):
        if settings is None:
            raise ApiError(503, "directoryMissing")
        db = await store.connect()
        try:
            await db.execute("BEGIN IMMEDIATE")
            async with db.execute("SELECT id,status FROM jobs") as cursor:
                jobs = {row["id"]: dict(row) for row in await cursor.fetchall()}
            if project_id.hex not in jobs:
                raise ApiError(404, "projectMissing")
            parents = {
                identifier: (read_origin(settings.workspace(identifier)) or {}).get("parent_id")
                for identifier in jobs
            }

            def root(identifier):
                seen = set()
                while parents.get(identifier) in jobs and identifier not in seen:
                    seen.add(identifier)
                    identifier = parents[identifier]
                return identifier

            selected = root(project_id.hex)
            ids = [identifier for identifier in jobs if root(identifier) == selected]
            if body.archived and any(
                jobs[i]["status"] in {"queued", "running", "awaiting_review"}
                for i in ids
            ):
                raise ApiError(409, "archiveVersion")
            for identifier in ids:
                await db.execute(
                    "INSERT INTO project_metadata(job_id,archived) VALUES(?,?) ON CONFLICT(job_id) DO UPDATE SET archived=excluded.archived",
                    (identifier, int(body.archived)),
                )
            await db.commit()
            return {"ok": True, "count": len(ids)}
        finally:
            await db.close()
