"""Upload, review, resume, progress and artifact endpoints for the main workflow."""

import asyncio
import json
import shutil
from pathlib import Path
from typing import Annotated
from uuid import UUID, uuid4
from weakref import WeakValueDictionary

from fastapi import File, Form, HTTPException, Request, UploadFile
from fastapi.responses import FileResponse, StreamingResponse
from pydantic import ValidationError

from ..architecture import validate_generated_structure
from ..consistency import source_hash, structure_hash
from ..generation_errors import generation_validation_message
from ..modeling import preview_directory
from ..public_errors import public_message
from ..recognition_checkpoint import (
    checkpoint_candidate,
    readable_issue,
    save_checkpoint,
    saved_candidate,
)
from ..schemas import ContinueRequest, JobOptions, StructureConfirmation
from ..store import TERMINAL, now
from .revisions import install_revision_routes
from .runtime import read_furniture_catalog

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
        raise HTTPException(422, "事件游标无效") from None
    if cursor > 2**63 - 1:
        raise HTTPException(422, "事件游标无效")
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
                json.dumps(seed, ensure_ascii=False), encoding="utf-8"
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

    async def enqueue_design(name, options, source, *, seed=None, message):
        job_id = uuid4().hex
        workspace = settings.workspace(job_id)
        await asyncio.to_thread(prepare_workspace, workspace, source, seed)
        try:
            await store.create(job_id, name, options.model_dump(), message=message)
        except HTTPException as exc:
            # The queue limit is checked before the job is inserted.
            if exc.status_code == 429:
                await asyncio.to_thread(shutil.rmtree, workspace, ignore_errors=True)
            raise
        app.state.runner.schedule(job_id)
        return public(await store.get(job_id))

    async def require_job(job_id):
        job = await store.get(str(job_id))
        if job is None:
            raise HTTPException(404, "任务不存在")
        return job

    @app.post("/api/jobs", status_code=201)
    async def upload(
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
                creation_mode=creation_mode,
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
            raise HTTPException(
                422, generation_validation_message(exc.errors())
            ) from exc
        from ..texture_assets import texture_info

        for category, ref in [
            ("walls", options.wall_material),
            ("floor", options.floor_material),
        ]:
            if ref and ref.startswith("texture:"):
                path = settings.data_dir / "materials" / f"{ref[8:]}.json"
                if not path.is_file() or not path.with_suffix(".png").is_file():
                    raise HTTPException(422, "所选 DIY 材质不存在，请重新选择")
                if category not in texture_info(path).get(
                    "categories", ["walls", "floor"]
                ):
                    raise HTTPException(422, "所选 DIY 材质用途不匹配")
        content = bytearray()
        try:
            while chunk := await file.read(1024 * 1024):
                content.extend(chunk)
                if len(content) > settings.max_upload_bytes:
                    raise HTTPException(413, "图片不能超过 20 MB")
            normalized = await asyncio.to_thread(normalize_image, bytes(content))
        except ValueError as exc:
            raise HTTPException(422, str(exc)) from exc
        finally:
            await file.close()
        if options.furniture_mode == "library":
            await asyncio.to_thread(read_furniture_catalog, settings)
        options = await resolve_model(options)
        name = (
            name.strip()
            or (file.filename or "我的户型").replace("\\", "/").split("/")[-1][:120]
        )
        return await enqueue_design(
            name, options, normalized, message="户型图上传成功，任务已加入队列"
        )

    @app.get("/api/jobs/{job_id}")
    async def detail(job_id: UUID):
        return public(await require_job(job_id.hex))

    @app.get("/api/jobs/{job_id}/timeline")
    async def timeline(job_id: UUID, after: int = 0, recent: bool = False):
        items = await store.events(job_id.hex, event_cursor(after), recent=recent)
        return {"items": items, "recent": True} if recent else {"items": items}

    @app.post("/api/jobs/{job_id}/cancel")
    async def cancel(job_id: UUID, request: Request):
        async with transition_lock(job_id):
            job = await require_job(job_id.hex)
            if job["status"] not in TERMINAL:
                await request.app.state.runner.cancel(job_id.hex)
            return public(await store.get(job_id.hex))

    @app.post("/api/jobs/{job_id}/confirm-structure")
    async def confirm_structure(
        job_id: UUID, document: StructureConfirmation, request: Request
    ):
        async with transition_lock(job_id):
            job = await require_job(job_id.hex)
            if job["status"] != "awaiting_review":
                raise HTTPException(409, "该任务不在结构确认阶段，请刷新任务状态")
            workspace = settings.workspace(job_id.hex)
            original = json.loads(
                (workspace / "structure.json").read_text(encoding="utf-8")
            )
            if document.revision != structure_hash(original):
                raise HTTPException(409, "结构版本已变化，请重新打开核对页面")
            if not document.layout.rooms or not document.layout.walls:
                raise HTTPException(422, "确认的户型必须包含空间和墙体")
            try:
                validate_generated_structure(document.layout)
            except ValueError as exc:
                raise HTTPException(422, str(exc)) from exc
            seed = json.loads(
                (workspace / "review-seed.json").read_text(encoding="utf-8")
            )
            if seed.get("source_sha256") and seed["source_sha256"] != source_hash(
                workspace / "source.png"
            ):
                raise HTTPException(409, "原图已变化，请重新识别后再确认")
            seed.pop("recognition_review", None)
            seed.update(
                layout=document.layout.model_dump(),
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
            temporary.write_text(json.dumps(seed, ensure_ascii=False), encoding="utf-8")
            temporary.replace(workspace / "rebuild-seed.json")
            claimed = await store.update(
                job_id.hex,
                status="queued",
                stage="结构已确认，准备家具规划",
                message="已保存确认的结构，后续建模锁定墙体与门窗",
                expected_status="awaiting_review",
            )
            if not claimed:
                raise HTTPException(409, "任务状态已变化，请刷新后重试")
            pending = request.app.state.runner.tasks.get(job_id.hex)
            if pending:
                await asyncio.gather(pending, return_exceptions=True)
            request.app.state.runner.schedule(job_id.hex)
            return public(await store.get(job_id.hex))

    @app.post("/api/jobs/{job_id}/recognition-review")
    async def open_recognition_review(job_id: UUID):
        async with transition_lock(job_id):
            job = await require_job(job_id.hex)
            if job["status"] == "awaiting_review":
                return public(job)
            if job["status"] != "failed":
                raise HTTPException(409, "此任务当前无需恢复识别平面图")
            workspace = settings.workspace(job_id.hex)
            try:
                detail, wire = saved_candidate(workspace)
                # Old records only retain the first attempt's typed candidate.
                import re

                match = re.search(r"Value error, (.*?) \[type=", detail)
                issue = readable_issue(
                    public_message(match.group(1) if match else "识别结构未通过校验")
                )
                attempts = [{"attempt": 1, "issues": [issue]}]
                from ..ai_cache import read_metrics

                metrics = read_metrics(workspace)
                recognition = next(
                    (
                        m
                        for m in reversed(metrics.get("stages", []))
                        if m.get("role") == "recognition"
                    ),
                    {},
                )
                if recognition.get("attempts", 1) >= 2:
                    attempts.append(
                        {
                            "attempt": 2,
                            "issues": ["后续修正未得到可用结果；旧任务未保存详细原因"],
                        }
                    )
                layout, review = checkpoint_candidate(wire, attempts)
                review["candidate_note"] = (
                    "这是该任务保存的第 1 次识别结果，供你对照原图检查。"
                )
                state = {
                    "job_id": job_id.hex,
                    "options": job["options"],
                    "layout": layout,
                    "recognition_review": review,
                    "agents": [],
                    "source_sha256": source_hash(workspace / "source.png"),
                }
                checkpoint = save_checkpoint(state, workspace, metrics)
            except (OSError, ValueError, TypeError, KeyError):
                raise HTTPException(
                    409, "没有可显示的完整识别结果，请重新识别；原图仍保留"
                ) from None
            claimed = await store.open_recognition_review(
                job_id.hex, job["updated_at"], checkpoint["result"]
            )
            if not claimed:
                raise HTTPException(409, "任务状态已变化，请刷新后重试")
            return public(await store.get(job_id.hex))

    @app.post("/api/jobs/{job_id}/continue")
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
                raise HTTPException(
                    409, "原图无法可靠识别，请更换户型图；设计偏好和原任务已保留"
                )
            if job["status"] in {"queued", "running"}:
                return public(job)
            if job["status"] not in {"failed", "cancelled"}:
                raise HTTPException(409, "此任务无需恢复，请刷新查看最新结果")
            if not (settings.workspace(job_id.hex) / "source.png").is_file():
                raise HTTPException(409, "原图已丢失，请重新上传；已有设计版本仍保留")
            task = runner.tasks.get(job_id.hex)
            if task is not None:
                await asyncio.gather(task, return_exceptions=True)
            if not await store.continue_job(job_id.hex, document.revision):
                raise HTTPException(409, "任务状态已变化，请刷新后再继续")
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
        if filename not in {"model.glb", "layout.json"} or not preview:
            raise HTTPException(404, "三维初稿尚未准备好")
        if v is not None and v != preview.get("structure_hash"):
            raise HTTPException(409, "三维初稿已经更新，请读取最新版本")
        path = preview_directory(settings.workspace(job_id.hex), preview) / filename
        if not path.is_file():
            raise HTTPException(404, "三维初稿文件不存在")
        return FileResponse(
            path,
            media_type="model/gltf-binary"
            if filename == "model.glb"
            else "application/json",
            headers={"Cache-Control": "no-store"},
        )

    @app.get("/api/jobs/{job_id}/artifacts/{filename}")
    async def artifact(job_id: UUID, filename: str):
        job = await require_job(job_id.hex)
        if filename not in ARTIFACTS:
            raise HTTPException(404, "文件不存在")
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
            raise HTTPException(409, "任务尚未成功完成")
        path = settings.workspace(job_id.hex) / filename
        if not path.is_file():
            raise HTTPException(404, "文件不存在")
        media = {
            "model.glb": "model/gltf-binary",
            "source.png": "image/png",
            "local-floorplan-mask.png": "image/png",
            "layout.json": "application/json",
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
