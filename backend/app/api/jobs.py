"""Upload, review, resume, progress and artifact endpoints for the main workflow."""

import asyncio
import json
import shutil
from pathlib import Path
from typing import Annotated
from uuid import UUID, uuid4
from weakref import WeakValueDictionary

from fastapi import File, Form, Request, UploadFile
from fastapi.exceptions import RequestValidationError
from fastapi.responses import FileResponse, StreamingResponse
from pydantic import ValidationError

from ..architecture import validate_generated_structure
from ..consistency import source_hash, structure_hash
from ..data_schema import SCHEMA_VERSION, IncompatibleData, read_project, read_seed
from ..modeling import preview_directory
from ..project_labels import project_label
from ..public_errors import ApiError, PublicInputError
from ..recognition_checkpoint import (
    checkpoint_candidate,
    save_checkpoint,
    saved_candidate,
)
from ..schemas import ContinueRequest, JobOptions, StructureConfirmation
from ..skills import request_language
from ..source_provenance import read_origin, validate_origin
from ..store import TERMINAL, now
from ..workflows.warnings import inherited_messages
from ..workspace import register_workspace
from .history import JobResponse
from .revisions import install_revision_routes
from .runtime import read_furniture_catalog


async def layout_response(path, *, preview=False):
    await asyncio.to_thread(read_project, path)
    headers = (
        {"Cache-Control": "no-store"}
        if preview else {"Content-Disposition": f'attachment; filename="{path.name}"'}
    )
    return FileResponse(path, media_type="application/json", headers=headers)


ARTIFACTS = {
    "source-alignment.json",
    "local-floorplan-mask.png",
    "pipeline-metrics.json",
    "source.png",
    "model.glb",
    "model.blend",
    "layout.json",
    "manifest.json",
    "blender.log",
    "modeling.log",
    "furniture-report.json",
    "quality-report.json",
    "consistency-report.json",
    "structure.json",
}


def event_cursor(value):
    try:
        cursor = max(0, int(value))
    except ValueError:
        raise ApiError(422, "eventCursor") from None
    if cursor > 2**63 - 1:
        raise ApiError(422, "eventCursor")
    return cursor


def prepare_workspace(workspace, source, seed):
    workspace.mkdir(parents=True)
    try:
        if isinstance(source, Path):
            shutil.copyfile(source, workspace / "source.png")
        else:
            (workspace / "source.png").write_bytes(source)
        if seed is not None:
            (workspace / "rebuild-seed.json").write_text(
                json.dumps({**seed, "schema_version": SCHEMA_VERSION}, ensure_ascii=False), encoding="utf-8"
            )
    except (OSError, TypeError, ValueError):
        shutil.rmtree(workspace, ignore_errors=True)
        raise


def install_job_routes(
    app,
    *,
    settings,
    store,
    library,
    public,
    normalize_image,
    resolve_model,
):
    transition_locks = WeakValueDictionary()

    def transition_lock(job_id):
        # 同一任务的确认文件、数据库状态和调度必须一起切换。其他方案可独立停止。
        return transition_locks.setdefault(job_id, asyncio.Lock())

    async def enqueue_design(name, options, source, *, seed=None, message_code):
        job_id = uuid4().hex
        workspace = settings.workspace(job_id)
        await asyncio.to_thread(prepare_workspace, workspace, source, seed)
        await register_workspace(
            store, workspace, job_id, name, options.model_dump(), message_code=message_code
        )
        app.state.runner.schedule(job_id)
        return public(await store.get(job_id))

    async def require_job(job_id):
        job = await store.get(str(job_id))
        if job is None:
            raise ApiError(404, "notFound")
        return job

    @app.post("/api/jobs", status_code=201, response_model=JobResponse)
    async def upload(
        request: Request,
        file: Annotated[UploadFile, File()],
        name: str = Form("", max_length=120),
        style: str = Form("natural"),
        style_description: str = Form("", max_length=1000),
        notes: str = Form(""),
        collaboration: bool = Form(True),
        creation_mode: str | None = Form(None),
        review_mode: str = Form("preview"),
        recognition_mode: str = Form("fast"),
        model: str = Form(""),
        reasoning_effort: str = Form(""),
        furniture_mode: str = Form("library"),
        wall_material: str = Form(""),
        floor_material: str = Form(""),
    ):
        try:
            options = JobOptions(
                output_language=request_language(request),
                creation_mode=creation_mode or ("roam" if furniture_mode == "basic" else "model"),
                style=style,
                style_description=style_description,
                notes=notes,
                collaboration=collaboration,
                review_mode=review_mode,
                recognition_mode=recognition_mode,
                model=model.strip() or None,
                reasoning_effort=reasoning_effort.strip() or None,
                furniture_mode=furniture_mode,
                wall_material=wall_material or None,
                floor_material=floor_material or None,
            )
        except ValidationError as exc:
            raise RequestValidationError(exc.errors(include_input=False)) from exc
        from ..texture_assets import texture_info

        for category, ref in [
            ("walls", options.wall_material),
            ("floor", options.floor_material),
        ]:
            if ref and ref.startswith("texture:"):
                path = settings.data_dir / "materials" / f"{ref[8:]}.json"
                if not path.is_file() or not path.with_suffix(".png").is_file():
                    raise ApiError(422, "missingTexture")
                try:
                    info = await asyncio.to_thread(texture_info, path)
                    categories = info.get("categories", ["walls", "floor"])
                    if not isinstance(categories, list):
                        raise TypeError("Invalid material categories")
                except (OSError, ValueError, TypeError, KeyError):
                    raise ApiError(422, "missingTexture") from None
                if category not in categories:
                    raise ApiError(422, "wrongTexture")
        content = bytearray()
        try:
            while chunk := await file.read(1024 * 1024):
                content.extend(chunk)
                if len(content) > settings.max_upload_bytes:
                    raise ApiError(413, "imageSize")
            normalized = await asyncio.to_thread(normalize_image, bytes(content))
        except PublicInputError as exc:
            raise ApiError(422, exc.code) from exc
        finally:
            await file.close()
        if options.furniture_mode == "library":
            await asyncio.to_thread(read_furniture_catalog, settings)
        options = await resolve_model(options)
        name = (
            name.strip()
            or (file.filename or project_label("myPlan")).replace("\\", "/").split("/")[-1][:120]
        )
        return await enqueue_design(
            name, options, normalized, message_code="uploaded"
        )

    @app.get("/api/jobs/{job_id}", response_model=JobResponse)
    async def detail(job_id: UUID):
        return public(await require_job(job_id.hex))

    @app.get("/api/jobs/{job_id}/timeline")
    async def timeline(job_id: UUID, after: int = 0, recent: bool = False):
        items = await store.events(job_id.hex, event_cursor(after), recent=recent)
        return {"items": items, "recent": True} if recent else {"items": items}

    @app.post("/api/jobs/{job_id}/cancel", response_model=JobResponse)
    async def cancel(job_id: UUID, request: Request):
        async with transition_lock(job_id):
            job = await require_job(job_id.hex)
            if job["status"] not in TERMINAL:
                await request.app.state.runner.cancel(job_id.hex)
            return public(await store.get(job_id.hex))

    @app.post("/api/jobs/{job_id}/confirm-structure", response_model=JobResponse)
    async def confirm_structure(
        job_id: UUID, document: StructureConfirmation, request: Request
    ):
        async with transition_lock(job_id):
            job = await require_job(job_id.hex)
            if job["status"] != "awaiting_review":
                raise ApiError(409, "notInReview")
            workspace = settings.workspace(job_id.hex)
            original = read_project(workspace / "structure.json")
            if document.revision != structure_hash(original):
                raise ApiError(409, "staleStructure")
            if not document.layout.rooms or not document.layout.walls:
                raise ApiError(422, "invalidLayout")
            if any(layer.parent_furniture_id for layer in document.layout.presentation_layers):
                raise ApiError(422, "invalidLayout")
            try:
                validate_generated_structure(document.layout)
            except ValueError as exc:
                raise ApiError(422, "planInvalid", detail=exc) from exc
            try:
                seed = read_seed(workspace / "review-seed.json")
                validate_origin(seed)
            except IncompatibleData:
                raise
            except (OSError, TypeError, ValueError) as exc:
                raise ApiError(409, "corruptOrigin") from exc
            if seed.get("source_sha256") and seed["source_sha256"] != source_hash(
                workspace / "source.png"
            ):
                raise ApiError(409, "changedSource")
            seed.pop("recognition_review", None)
            seed.update(
                layout=document.layout.model_dump(),
                layout_messages=inherited_messages(job["result"], "layout", document.layout.warnings),
                awaiting_review=False,
                confirmed_structure=True,
                confirmation={
                    "structure_hash": structure_hash(document.layout),
                    "source_sha256": source_hash(workspace / "source.png"),
                    "confirmed_at": now(),
                    "method": "user_review",
                },
            )
            seed.pop("result", None)
            temporary = workspace / "rebuild-seed.json.tmp"
            temporary.write_text(json.dumps({**seed, "schema_version": SCHEMA_VERSION}, ensure_ascii=False), encoding="utf-8")
            temporary.replace(workspace / "rebuild-seed.json")
            claimed = await store.update(
                job_id.hex,
                status="queued",
                stage_code="confirmed",
                message_code="confirmed",
                expected_status="awaiting_review",
            )
            if not claimed:
                raise ApiError(409, "stale")
            pending = request.app.state.runner.tasks.get(job_id.hex)
            if pending:
                await asyncio.gather(pending, return_exceptions=True)
            request.app.state.runner.schedule(job_id.hex)
            return public(await store.get(job_id.hex))

    @app.post("/api/jobs/{job_id}/recognition-review", response_model=JobResponse)
    async def open_recognition_review(job_id: UUID):
        async with transition_lock(job_id):
            job = await require_job(job_id.hex)
            if job["status"] == "awaiting_review":
                return public(job)
            if job["status"] != "failed":
                raise ApiError(409, "noRecovery")
            workspace = settings.workspace(job_id.hex)
            try:
                from ..ai_cache import read_metrics

                attempts, wire = saved_candidate(workspace)
                metrics = read_metrics(workspace)
                layout, review = checkpoint_candidate(wire, attempts)
                review["candidate_attempt"] = attempts[-1]["attempt"]
                origin = read_origin(workspace)
                if origin is None:
                    raise ApiError(409, "corruptOrigin")
                state = {
                    **origin,
                    "job_id": job_id.hex,
                    "options": job["options"],
                    "layout": layout,
                    "recognition_review": review,
                    "agents": [],
                    "source_sha256": source_hash(workspace / "source.png"),
                }
                checkpoint = save_checkpoint(state, workspace, metrics)
            except (OSError, ValueError, TypeError, KeyError):
                raise ApiError(409, "recognitionIncomplete") from None
            claimed = await store.open_recognition_review(
                job_id.hex, job["updated_at"], checkpoint["result"]
            )
            if not claimed:
                raise ApiError(409, "stale")
            return public(await store.get(job_id.hex))

    @app.post("/api/jobs/{job_id}/continue", response_model=JobResponse)
    async def continue_generation(
        job_id: UUID, document: ContinueRequest, request: Request
    ):
        # 与确认结构共用锁，等待上一轮 runner 彻底结束再重开终态。
        async with transition_lock(job_id):
            job = await require_job(job_id.hex)
            runner = request.app.state.runner
            if ((job.get("result") or {}).get("failure") or {}).get(
                "code"
            ) == "input_image_rejected":
                raise ApiError(409, "recognitionRejected")
            if job["status"] in {"queued", "running"}:
                return public(job)
            if job["status"] not in {"failed", "cancelled"}:
                raise ApiError(409, "noResume")
            if not (settings.workspace(job_id.hex) / "source.png").is_file():
                raise ApiError(409, "sourceMissing")
            task = runner.tasks.get(job_id.hex)
            if task is not None:
                await asyncio.gather(task, return_exceptions=True)
            if not await store.continue_job(job_id.hex, document.revision):
                raise ApiError(409, "resumeConflict")
            runner.schedule(job_id.hex, resume=True)
            return public(await store.get(job_id.hex))

    install_revision_routes(
        app,
        settings=settings,
        library=library,
        public=public,
        require_job=require_job,
        resolve_model=resolve_model,
        enqueue_design=enqueue_design,
    )

    @app.get("/api/jobs/{job_id}/events")
    async def events(
        job_id: UUID, request: Request, after: int = 0, compact: bool = False
    ):
        await require_job(job_id.hex)
        cursor = event_cursor(request.headers.get("last-event-id") or after)

        async def stream():
            nonlocal cursor
            ticks = 0
            while not await request.is_disconnected():
                page = await store.event_page(job_id.hex, cursor, compact=compact)
                if page.items:
                    cursor = page.items[-1]["id"]
                if compact and (page.items or page.job):
                    data = {
                        "items": page.items,
                        "job": public(page.job) if page.job else None,
                    }
                    yield f"id: {cursor}\ndata: {json.dumps(data, ensure_ascii=False)}\n\n"
                elif not compact:
                    for event in page.items:
                        yield f"id: {event['id']}\ndata: {json.dumps(event, ensure_ascii=False)}\n\n"
                if page.finished:
                    break
                if page.more:
                    continue
                ticks += 1
                if ticks % 20 == 0:
                    yield ": keep-alive\n\n"
                await asyncio.sleep(0.5)

        return StreamingResponse(
            stream(),
            media_type="text/event-stream",
            headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
        )

    @app.get("/api/jobs/{job_id}/preview/{filename}")
    async def initial_artifact(job_id: UUID, filename: str, v: str | None = None):
        job = await require_job(job_id.hex)
        preview = (job.get("result") or {}).get("preview")
        if filename not in {"model.glb", "layout.json"} or not preview or not preview.get("snapshot"):
            raise ApiError(404, "previewPending")
        if v is not None and v != preview.get("structure_hash"):
            raise ApiError(409, "previewChanged")
        path = preview_directory(settings.workspace(job_id.hex), preview) / filename
        if not path.is_file():
            raise ApiError(404, "previewMissing")
        if filename == "layout.json":
            return await layout_response(path, preview=True)
        return FileResponse(
            path,
            media_type="model/gltf-binary",
            headers={"Cache-Control": "no-store"},
        )

    @app.get("/api/jobs/{job_id}/artifacts/{filename}")
    async def artifact(job_id: UUID, filename: str):
        job = await require_job(job_id.hex)
        if filename not in ARTIFACTS:
            raise ApiError(404, "fileMissing")
        if (
            filename
            in {
                "model.glb",
                "model.blend",
                "layout.json",
                "manifest.json",
                "furniture-report.json",
                "quality-report.json",
                "consistency-report.json",
            }
            and job["status"] != "succeeded"
        ):
            raise ApiError(409, "taskIncomplete")
        path = settings.workspace(job_id.hex) / filename
        if not path.is_file():
            raise ApiError(404, "fileMissing")
        if filename in {"layout.json", "structure.json"}:
            return await layout_response(path)
        media = {
            "model.glb": "model/gltf-binary",
            "source.png": "image/png",
            "local-floorplan-mask.png": "image/png",
            "manifest.json": "application/json",
            "furniture-report.json": "application/json",
            "quality-report.json": "application/json",
            "blender.log": "text/plain",
            "modeling.log": "text/plain",
        }.get(filename, "application/octet-stream")
        return FileResponse(
            path,
            media_type=media,
            filename=filename,
            content_disposition_type="inline"
            if filename in {"source.png", "model.glb", "local-floorplan-mask.png"}
            else "attachment",
        )
