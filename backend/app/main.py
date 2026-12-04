import asyncio
import json
import shutil
import warnings
from contextlib import asynccontextmanager
from io import BytesIO
from pathlib import Path
from typing import Annotated
from uuid import UUID, uuid4

from fastapi import Body, FastAPI, File, Form, HTTPException, Request, UploadFile
from starlette.exceptions import HTTPException as StarletteHTTPException
from .public_errors import public_message
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse, StreamingResponse
from .frontend_files import FrontendFiles
from langgraph.checkpoint.sqlite.aio import AsyncSqliteSaver
from PIL import Image, ImageOps, UnidentifiedImageError
from pydantic import ValidationError
from starlette.middleware.trustedhost import TrustedHostMiddleware

from .architecture import validate_generated_structure
from .ai_providers import AIClientRouter, model_provider
from .ai_routes import install_ai_routes
from .codex import CodexClient, CodexError
from .config import ROOT, Settings
from .consistency import source_hash, structure_hash
from .deliverables import install_delivery_routes
from .diy import DiyService, install_diy_routes
from .gaussian_routes import install_gaussian_routes
from .gaussian_refinement import install_gaussian_refinement
from .generation_errors import generation_validation_message
from .idempotency import install_idempotency
from .instance_lock import instance_lock
from .data_maintenance import prepare_data
from .ai_cache import StageCache
from .maintenance_routes import install_maintenance_routes
from .runtime_identity import instance_id, project_id
from .library import LibraryService, install_library_routes
from .local_review import install_local_review_routes
from .interior_image import install_interior_image_route
from .project_transfer import install_transfer_routes
from .recovery import recoverable_recognition
from .recognition_checkpoint import checkpoint_candidate, has_saved_candidate, readable_issue, save_checkpoint, saved_candidate
from .request_limits import RequestLimits
from .schemas import (
    ContinueRequest,
    Furnishing,
    JobOptions,
    Layout,
    ManualEditRequest,
    RetryRequest,
    StructureConfirmation,
    validate_furnishing,
)
from .skills import SkillRegistry
from .store import TERMINAL, Store, now
from .surface_ai import SurfaceGenerationService, install_surface_creation_routes
from .texture_assets import install_texture_routes
from .workflow import JobRunner, create_graph
from .workspace import initialize_workspace, install_workspace_routes

ALLOWED_ORIGINS = {
    "http://127.0.0.1:8000",
    "http://localhost:8000",
}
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


def normalize_image(content: bytes) -> bytes:
    try:
        with warnings.catch_warnings():
            warnings.simplefilter("error", Image.DecompressionBombWarning)
            with Image.open(BytesIO(content)) as image:
                if image.format not in {"PNG", "JPEG", "WEBP"}:
                    raise ValueError("仅支持 PNG、JPG 和 WebP 户型图")
                if image.width * image.height > 40_000_000:
                    raise ValueError("图片像素过大，请缩小至 4000 万像素以内")
                image.load()
                image = ImageOps.exif_transpose(image).convert("RGBA")
                background = Image.new("RGBA", image.size, "white")
                image = Image.alpha_composite(background, image).convert("RGB")
                image.thumbnail((4096, 4096))
                out = BytesIO()
                image.save(out, format="PNG")
                return out.getvalue()
    except (
        UnidentifiedImageError,
        OSError,
        Image.DecompressionBombError,
        Image.DecompressionBombWarning,
    ) as exc:
        raise ValueError("图片损坏或尺寸过大，请上传有效的户型图片") from exc


def create_app(settings=None, *, client=None, model_builder=None):
    settings = settings or Settings()
    allowed_origins = ALLOWED_ORIGINS | {
        f"http://127.0.0.1:{settings.frontend_port}",
        f"http://localhost:{settings.frontend_port}",
    }
    store = Store(settings.db_path)
    codex = AIClientRouter(settings, client or CodexClient(settings))
    registry = SkillRegistry(settings.skills_dir)
    diy = DiyService(settings, store, codex, registry)
    library = LibraryService(settings, store, diy)
    surfaces = SurfaceGenerationService(
        settings, store, client=codex, registry=registry
    )
    confirmation_lock = asyncio.Lock()

    @asynccontextmanager
    async def service_lifespan(app):
        cache = StageCache(settings.data_dir / "ai-cache")
        async def maintain_cache():
            while True:
                try:
                    await asyncio.to_thread(cache.prune)
                except OSError:
                    pass  # Cache housekeeping must not interrupt saved projects.
                await asyncio.sleep(6 * 3600)
        await store.initialize()
        await surfaces.initialize()
        await initialize_workspace(store)
        await diy.initialize()
        interrupted_jobs = await store.recover()
        async with AsyncSqliteSaver.from_conn_string(
            str(settings.data_dir / "graph.sqlite3")
        ) as checkpoints:
            await checkpoints.setup()
            kwargs = {"model_builder": model_builder} if model_builder else {}
            graph = create_graph(
                settings, store, codex, registry, checkpoints, library=library, **kwargs
            )
            app.state.runner = JobRunner(graph, store, settings.concurrency, settings)
            for job_id in interrupted_jobs:
                app.state.runner.schedule(job_id, resume=True)
            await diy.resume_queued()
            await surfaces.resume_queued()
            await resume_interior_images()
            cache_task = asyncio.create_task(maintain_cache())
            try:
                yield
            finally:
                cache_task.cancel()
                try:
                    await cache_task
                except asyncio.CancelledError:
                    pass
                await app.state.codex_login.close()
                await app.state.codex_installer.close()
                await surfaces.close()
                await close_interior_images()
                await app.state.runner.close()
                await diy.close()
                await codex.stop()

    @asynccontextmanager
    async def lifespan(app):
        with instance_lock(settings.data_dir):
            await asyncio.to_thread(prepare_data, settings.data_dir)
            async with service_lifespan(app):
                yield

    app = FastAPI(title="LayoutSculpt户型工作台", version="2.1.0", lifespan=lifespan)

    @app.exception_handler(RequestValidationError)
    async def validation_error(request, exc):
        if request.method == "POST" and request.url.path == "/api/jobs":
            return JSONResponse(
                {"detail": generation_validation_message(exc.errors())}, status_code=422
            )
        return JSONResponse({"detail": generation_validation_message(exc.errors())}, status_code=422)

    @app.exception_handler(StarletteHTTPException)
    async def http_error(request, exc):
        detail = public_message(exc.detail) if isinstance(exc.detail, str) else "请求参数无效，请检查后重试。"
        return JSONResponse({"detail": detail}, status_code=exc.status_code, headers=exc.headers)

    @app.exception_handler(Exception)
    async def unexpected_error(request, exc):
        import logging
        logging.getLogger(__name__).error("请求失败 %s %s (%s)", request.method, request.url.path, type(exc).__name__)
        return JSONResponse({"detail": "本地服务暂时无法完成此操作，请稍后重试；当前设计已保留。"}, status_code=500)

    app.state.store = store
    app.state.settings = settings
    app.state.ai_client = codex
    app.state.diy = diy
    app.state.surface_generations = surfaces
    install_ai_routes(app, settings, codex)
    install_maintenance_routes(app, settings)
    install_gaussian_routes(app)
    install_idempotency(app, store, lambda job: public(job))
    app.add_middleware(RequestLimits)
    app.add_middleware(
        TrustedHostMiddleware,
        allowed_hosts=["127.0.0.1", "localhost", "[::1]"]
        + (["testserver"] if client is not None else []),
    )
    app.add_middleware(
        CORSMiddleware,
        allow_origins=list(allowed_origins),
        allow_methods=["GET", "POST"],
        allow_headers=["Content-Type", "Last-Event-ID", "Idempotency-Key"],
    )

    @app.middleware("http")
    async def restrict_local_writes(request, call_next):
        if (
            request.method not in {"GET", "HEAD", "OPTIONS"}
            and request.headers.get("origin")
            and request.headers["origin"] not in allowed_origins
        ):
            return JSONResponse(
                {"detail": "当前页面地址与服务配置不一致，保存或添加未执行。请保留当前编辑内容，从 http://127.0.0.1:8000 打开工作台；开发模式请统一 STUDIO_FRONTEND_PORT 并重启前后端。"}, status_code=403
            )
        return await call_next(request)

    async def require_job(job_id):
        job = await store.get(str(job_id))
        if job is None:
            raise HTTPException(404, "任务不存在")
        return job

    def public(job):
        from .source_provenance import source_kind
        if job.get("status") == "succeeded" and job.get("result") and not job["result"].get("consistency", {}).get("source_kind"):
            kind = source_kind(settings, job)
            if kind == "authored_sample":
                job = {**job, "result": {**job["result"], "consistency": {**job["result"].get("consistency", {}), "source_kind": kind}}}
        seed = settings.workspace(job["id"]) / "rebuild-seed.json"
        warning = None
        try:
            origin = json.loads(seed.read_text(encoding="utf-8")) if seed.exists() else {}
            if not isinstance(origin, dict):
                raise ValueError("invalid seed")
        except (OSError, ValueError):
            origin = {}
            warning = "此任务的版本关联记录损坏，原图和成果仍保留，请从成果包恢复为独立项目。"
        return {
            **job,
            "error": public_message(job["error"]) if job.get("error") else None,
            "record_warning": warning,
            "source_url": f"/api/jobs/{job['id']}/artifacts/source.png",
            "rebuild_of": origin.get("rebuild_of"),
            "edited_of": origin.get("edited_of"),
            "refine_of": origin.get("refine_of"),
            "restructure_of": origin.get("restructure_of"),
            "reidentify_of": origin.get("reidentify_of"),
            "can_recover_structure": recoverable_recognition(settings, job) is not None,
            "can_review_recognition": job["status"] == "failed" and has_saved_candidate(settings.workspace(job["id"])),
        }

    def read_furniture_catalog():
        try:
            data = json.loads(settings.furniture_catalog.read_text(encoding="utf-8"))
            root = settings.furniture_catalog.resolve().parent
            for key in ["version", "license", "items"]:
                if key not in data:
                    raise ValueError("资产索引不完整")
            if not data["items"] or any(
                not (root / "glb" / f"{item['kind']}.glb").is_file()
                for item in data["items"]
            ):
                raise ValueError("家具 GLB 资产不完整")
            return data
        except (OSError, ValueError, KeyError) as exc:
            raise HTTPException(
                503,
                "家具 GLB 资产库不可用，请检查 assets/furniture/glb",
            ) from exc

    @app.get("/api/client-access")
    async def client_access(origin: str = ""):
        # Read-only identification. The middleware still authorizes every write.
        return JSONResponse({
            "application": "layoutsculpt", "protocol": 1,
            "project_id": project_id(), "instance_id": instance_id(settings),
            "origin": origin, "write_allowed": origin in allowed_origins,
        }, headers={"Cache-Control": "no-store"})

    @app.get("/api/health")
    async def health():
        try:
            assets = read_furniture_catalog()
            asset_status = {
                "available": True,
                "version": assets["version"],
                "count": len(assets["items"]),
            }
        except HTTPException:
            asset_status = {"available": False}
        return {
            "status": "ok",
            "api_version": "2.1.0",
            "capabilities": ["custom_style", "project_restore", "atomic_creation", "surface_model_selection", "ai_provider_selection", "architecture_openings", "evidence_recognition"],
            "codex": {
                "available": bool(
                    shutil.which(getattr(codex.local, "command", settings.codex_command))
                    or Path(getattr(codex.local, "command", settings.codex_command)).is_file()
                ),
                "connected": codex.alive,
                "model": settings.codex_model or "使用本地 Codex 配置",
            },
            "ai": {"provider": codex.connections.data["default_provider"], "deepseek_configured": bool(codex.connections.data.get("secret")) and not codex.connections.error},
            "model_builder": {"available": True, "engine": "trimesh"},
            "furniture_library": asset_status,
            "architecture": ["React", "FastAPI", "LangChain", "LangGraph", "SQLite"],
            "skills": registry.list(),
        }

    @app.post("/api/runtime/check")
    async def check_runtime():
        try:
            if codex.connections.data["default_provider"] == "deepseek":
                await codex.list_models(provider="deepseek")
            else:
                await codex.ensure_started()
        except Exception as exc:
            raise HTTPException(503, str(exc)) from exc
        return await health()

    @app.get("/api/skills")
    async def skills():
        return {"items": registry.list()}

    @app.get("/api/furniture")
    async def furniture_catalog():
        data = read_furniture_catalog()
        return {key: data[key] for key in ["version", "license", "items"]}

    @app.get("/api/models")
    async def models(refresh: bool = False, provider: str | None = None):
        try:
            return await codex.list_models(refresh=refresh, provider=provider)
        except CodexError as exc:
            raise HTTPException(503, str(exc)) from None
        except Exception:
            raise HTTPException(503, "无法读取模型，请在 AI 接入中检查连接后重试。") from None

    async def resolve_model(options, require_image=True):
        catalog = await models(provider=model_provider(options.model) if options.model else None)
        selected = options.model or catalog["default_model"]
        item = next((m for m in catalog["items"] if m["id"] == selected), None)
        if not item:
            raise HTTPException(422, "所选模型已不可用，请刷新模型列表后重新选择")
        if item.get("available") is False:
            raise HTTPException(
                422,
                item.get("unavailable_reason") or "所选模型当前不可用，请选择其他模型",
            )
        if require_image and item["supports_image"] is False:
            raise HTTPException(422, "所选模型不支持图片，请选择支持图片理解的模型")
        options.model = selected
        if options.reasoning_effort and options.reasoning_effort not in item["efforts"]:
            raise HTTPException(
                422, "所选模型不支持该推理强度，请刷新模型列表后重新选择"
            )
        effort = options.reasoning_effort or settings.codex_effort
        options.reasoning_effort = (
            effort if effort in item["efforts"] else item["default_effort"]
        )
        return options

    install_gaussian_refinement(app, codex, resolve_model)
    install_workspace_routes(app, store, settings, library)
    install_local_review_routes(app, store, settings, codex, registry, resolve_model)
    resume_interior_images, close_interior_images = install_interior_image_route(
        app, codex, settings.data_dir
    )
    from .furniture_local import install_furniture_local
    install_furniture_local(app, store, settings, codex, registry, resolve_model, library)
    install_texture_routes(app, settings)
    install_surface_creation_routes(app, settings, surfaces, resolve_model)
    install_delivery_routes(app, store, settings)
    install_transfer_routes(app, store, settings, public, normalize_image)
    install_diy_routes(app, diy, resolve_model)
    install_library_routes(app, library)
    from .asset_management import install_asset_management_routes
    install_asset_management_routes(app, library)
    from .job_pages import install_job_pages
    install_job_pages(app, store, public)

    @app.get("/api/jobs/changes")
    async def changed_jobs(cursor: str = ""):
        parts = cursor.split("|", 1) if cursor else ["", ""]
        if len(parts) != 2 or len(cursor) > 100:
            raise HTTPException(422, "任务游标无效")
        db = await store.connect()
        try:
            async with db.execute(
                "SELECT * FROM jobs WHERE updated_at>? OR (updated_at=? AND id>?) ORDER BY updated_at,id LIMIT 201",
                (parts[0], parts[0], parts[1]),
            ) as rows:
                values = [store.decode(r) for r in await rows.fetchall()]
            more = len(values) > 200
            values = values[:200]
            return {
                "items": [public(j) for j in values],
                "cursor": f"{values[-1]['updated_at']}|{values[-1]['id']}"
                if values
                else cursor,
                "more": more,
            }
        finally:
            await db.close()

    @app.get("/api/jobs")
    async def jobs():
        return {"items": [public(job) for job in await store.list()]}

    @app.post("/api/jobs", status_code=201)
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
            raise HTTPException(422, generation_validation_message(exc.errors())) from exc
        from .texture_assets import texture_info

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
            read_furniture_catalog()
        options = await resolve_model(options)
        job_id = uuid4().hex
        workspace = settings.workspace(job_id)
        workspace.mkdir(parents=True, exist_ok=True)
        await asyncio.to_thread((workspace / "source.png").write_bytes, normalized)
        name = (
            name.strip()
            or (file.filename or "我的户型").replace("\\", "/").split("/")[-1][:120]
        )
        await store.create(job_id, name, options.model_dump())
        request.app.state.runner.schedule(job_id)
        return public(await store.get(job_id))

    @app.get("/api/jobs/{job_id}")
    async def detail(job_id: UUID):
        return public(await require_job(job_id.hex))

    @app.get("/api/jobs/{job_id}/timeline")
    async def timeline(job_id: UUID, after: int = 0):
        await require_job(job_id.hex)
        return {"items": await store.events(job_id.hex, max(0, after))}

    @app.post("/api/jobs/{job_id}/cancel")
    async def cancel(job_id: UUID, request: Request):
        job = await require_job(job_id.hex)
        if job["status"] not in TERMINAL:
            await request.app.state.runner.cancel(job_id.hex)
        return public(await store.get(job_id.hex))

    @app.post("/api/jobs/{job_id}/confirm-structure")
    async def confirm_structure(
        job_id: UUID, document: StructureConfirmation, request: Request
    ):
        async with confirmation_lock:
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
            if seed.get("source_sha256") and seed["source_sha256"] != source_hash(workspace / "source.png"):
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
        async with confirmation_lock:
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
                issue = readable_issue(public_message(match.group(1) if match else "识别结构未通过校验"))
                attempts = [{"attempt": 1, "issues": [issue]}]
                from .ai_cache import read_metrics
                metrics = read_metrics(workspace)
                recognition = next((m for m in reversed(metrics.get("stages", [])) if m.get("role") == "recognition"), {})
                if recognition.get("attempts", 1) >= 2:
                    attempts.append({"attempt": 2, "issues": ["后续修正未得到可用结果；旧任务未保存详细原因"]})
                layout, review = checkpoint_candidate(wire, attempts)
                review["candidate_note"] = "这是该任务保存的第 1 次识别结果，供你对照原图检查。"
                state = {"job_id": job_id.hex, "options": job["options"], "layout": layout,
                         "recognition_review": review, "agents": [],
                         "source_sha256": source_hash(workspace / "source.png")}
                checkpoint = save_checkpoint(state, workspace, metrics)
            except (OSError, ValueError, TypeError, KeyError):
                raise HTTPException(409, "没有可显示的完整识别结果，请重新识别；原图仍保留") from None
            claimed = await store.open_recognition_review(job_id.hex, job["updated_at"], checkpoint["result"])
            if not claimed:
                raise HTTPException(409, "任务状态已变化，请刷新后重试")
            return public(await store.get(job_id.hex))

    @app.post("/api/jobs/{job_id}/continue")
    async def continue_generation(job_id: UUID, document: ContinueRequest, request: Request):
        # 与确认结构共用锁，等待上一轮 runner 彻底结束再重开终态。
        async with confirmation_lock:
            job = await require_job(job_id.hex)
            runner = request.app.state.runner
            if ((job.get("result") or {}).get("failure") or {}).get("code") == "input_image_rejected":
                raise HTTPException(409, "原图无法可靠识别，请更换户型图；设计偏好和原任务已保留")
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

    @app.post("/api/jobs/{job_id}/retry", status_code=201)
    async def retry(
        job_id: UUID,
        request: Request,
        changes: RetryRequest | None = Body(default=None),
    ):
        previous = await require_job(job_id.hex)
        if previous["status"] not in {"failed", "cancelled", "awaiting_review"}:
            raise HTTPException(409, "仅失败或取消的任务可以重试")
        source = settings.workspace(job_id.hex) / "source.png"
        if not source.exists():
            raise HTTPException(409, "原图已丢失，请重新上传")
        seed_path = settings.workspace(job_id.hex) / "rebuild-seed.json"
        options = JobOptions.model_validate(previous["options"])
        if changes and changes.reuse_structure:
            layout = recoverable_recognition(settings, previous)
            if layout is None:
                raise HTTPException(409, "没有可恢复的有效识别结构，请重新识别户型图")
            timed_out = "超时" in (previous.get("error") or "")
            reason = "AI 结构复核超时" if timed_out else "AI 结构复核未完成"
            warning = f"{reason}，已恢复通过几何校验的识别结构。"
            if len(layout.warnings) < 30 and warning not in layout.warnings:
                layout.warnings.append(warning)
            new_id = uuid4().hex
            workspace = settings.workspace(new_id)
            workspace.mkdir(parents=True)
            await asyncio.to_thread(shutil.copyfile, source, workspace / "source.png")
            (workspace / "rebuild-seed.json").write_text(
                json.dumps(
                    {
                        "layout": layout.model_dump(),
                        "recovered_structure_of": job_id.hex,
                        "ai_review": {
                            "status": "timed_out" if timed_out else "incomplete",
                            "message": warning,
                        },
                        "agents": [],
                    },
                    ensure_ascii=False,
                ),
                encoding="utf-8",
            )
            await store.create(new_id, previous["name"], options.model_dump())
            request.app.state.runner.schedule(new_id)
            return public(await store.get(new_id))
        if changes:
            overrides = changes.model_dump(
                exclude_unset=True, exclude={"reuse_structure", "reidentify"}
            )
            if (
                "model" in overrides
                and overrides["model"] != options.model
                and "reasoning_effort" not in overrides
            ):
                overrides["reasoning_effort"] = None
            options = options.model_copy(update=overrides)
        seed = (
            json.loads(seed_path.read_text(encoding="utf-8"))
            if seed_path.exists()
            else {}
        )
        if (
            changes
            or not seed
            or any(
                seed.get(key)
                for key in ("refine_of", "restructure_of", "confirmed_structure")
            )
        ):
            options = await resolve_model(options)
        new_id = uuid4().hex
        workspace = settings.workspace(new_id)
        workspace.mkdir(parents=True)
        await asyncio.to_thread(shutil.copyfile, source, workspace / "source.png")
        if changes and changes.reidentify:
            (workspace / "rebuild-seed.json").write_text(json.dumps({"reidentify_of": previous["id"]}), encoding="utf-8")
        elif seed_path.exists():
            await asyncio.to_thread(
                shutil.copyfile, seed_path, workspace / "rebuild-seed.json"
            )
        await store.create(new_id, previous["name"], options.model_dump())
        request.app.state.runner.schedule(new_id)
        return public(await store.get(new_id))

    @app.post("/api/jobs/{job_id}/rebuild", status_code=201)
    async def rebuild(
        job_id: UUID, request: Request, replan: bool = False, restructure: bool = False
    ):
        previous = await require_job(job_id.hex)
        if previous["status"] != "succeeded":
            raise HTTPException(409, "请等待户型生成成功后再更新家具")
        source_dir = settings.workspace(job_id.hex)
        try:
            data = json.loads((source_dir / "layout.json").read_text(encoding="utf-8"))
            layout = Layout.model_validate(
                {key: data[key] for key in Layout.model_fields if key in data}
            )
            furniture = Furnishing.model_validate(
                {"items": data["furniture"], "notes": data.get("furniture_notes", [])}
            )
            validate_furnishing(furniture, layout)
            if not (source_dir / "source.png").exists():
                raise ValueError("原图缺失")
        except (OSError, ValueError, KeyError) as exc:
            raise HTTPException(409, "原始结构数据不完整，请重新上传户型图") from exc
        await furniture_catalog()
        options = JobOptions.model_validate(
            {**previous["options"], "furniture_mode": "library"}
        )
        if replan or restructure:
            options = await resolve_model(options)
        new_id = uuid4().hex
        workspace = settings.workspace(new_id)
        workspace.mkdir(parents=True)
        await asyncio.to_thread(
            shutil.copyfile, source_dir / "source.png", workspace / "source.png"
        )
        seed = {
            "layout": layout.model_dump(),
            "furniture": furniture.model_dump(),
            "render_style": previous["result"].get("render_style"),
            "style_scheme": previous["result"].get("style_scheme", {}),
            "rebuild_of": previous["id"],
            "source_kind": public(previous)["result"].get("consistency", {}).get("source_kind", "uploaded_plan"),
        }
        inherited = previous["result"].get("consistency", {}).get("confirmation")
        if (
            inherited
            and not restructure
            and inherited["structure_hash"] == structure_hash(layout)
        ):
            seed["confirmation"] = inherited
        if restructure:
            seed["restructure_of"] = previous["id"]
        elif replan:
            seed["refine_of"] = previous["id"]
            # “继续布置”只补缺项，完整方案的“重新规划”仍可重新设计。
            seed["furnishing_resume"] = bool(
                previous["result"].get("quality", {}).get("furnishing_complete") is False
                and furniture.items
                and previous["result"].get("quality", {}).get("functional_gaps")
            )
            if seed["furnishing_resume"]:
                quality = previous["result"]["quality"]
                seed["furnishing_targets"] = quality.get("pending_furniture", [
                    gap["room_id"] for gap in quality["functional_gaps"]
                ])
        else:
            seed["preserve_design"] = bool(
                previous["result"].get("edited_of")
                or previous["result"].get("design_mode") == "manual"
            )
            if previous["result"].get("quality", {}).get("furnishing_complete") is False:
                seed["furnishing_status"] = "incomplete"
                seed["furnishing_targets"] = previous["result"]["quality"].get("pending_furniture", [])
        (workspace / "rebuild-seed.json").write_text(
            json.dumps(seed, ensure_ascii=False), encoding="utf-8"
        )
        await store.create(
            new_id,
            previous["name"][:100]
            + (
                " · 结构复核"
                if restructure
                else " · 优化方案"
                if replan
                else " · 效果更新"
            ),
            options.model_dump(),
            message="对照原图复核墙体、门窗与房间连通，再生成新方案"
            if restructure
            else "保留户型结构，重新规划家具与照明"
            if replan
            else "保留布局，更新材质、灯具与三维细节",
        )
        request.app.state.runner.schedule(new_id)
        return public(await store.get(new_id))

    @app.post("/api/jobs/{job_id}/edit", status_code=201)
    async def edit(job_id: UUID, document: ManualEditRequest, request: Request):
        previous = await require_job(job_id.hex)
        if previous["status"] != "succeeded":
            raise HTTPException(409, "请等待户型生成成功后再进行人工设计")
        document.furniture = await library.resolve_furnishing(document.furniture)
        source = settings.workspace(job_id.hex) / "source.png"
        if not source.is_file():
            raise HTTPException(409, "原始户型图缺失，无法创建设计版本")
        options = JobOptions.model_validate(previous["options"])
        if options.furniture_mode == "library":
            read_furniture_catalog()
        new_id = uuid4().hex
        workspace = settings.workspace(new_id)
        workspace.mkdir(parents=True)
        await asyncio.to_thread(shutil.copyfile, source, workspace / "source.png")
        seed = {
            "render_style": previous["result"].get("render_style"),
            "style_scheme": previous["result"].get("style_scheme", {}),
            "layout": document.layout.model_dump(),
            "furniture": document.furniture.model_dump(),
            "rebuild_of": previous["id"],
            "edited_of": previous["id"],
            "source_kind": public(previous)["result"].get("consistency", {}).get("source_kind", "uploaded_plan"),
        }
        inherited = previous["result"].get("consistency", {}).get("confirmation")
        if inherited and inherited["structure_hash"] == structure_hash(document.layout):
            seed["confirmation"] = inherited
        (workspace / "rebuild-seed.json").write_text(
            json.dumps(seed, ensure_ascii=False), encoding="utf-8"
        )
        await store.create(
            new_id,
            document.name.strip() or "人工设计方案",
            options.model_dump(),
            message="人工设计已保存，正在准备生成新的三维版本",
        )
        request.app.state.runner.schedule(new_id)
        return public(await store.get(new_id))

    @app.get("/api/jobs/{job_id}/events")
    async def events(job_id: UUID, request: Request, after: int = 0):
        await require_job(job_id.hex)
        try:
            cursor = max(0, int(request.headers.get("last-event-id") or after))
        except ValueError:
            raise HTTPException(422, "事件游标无效")

        async def stream():
            nonlocal cursor
            ticks = 0
            while not await request.is_disconnected():
                batch = await store.events(job_id.hex, cursor)
                for event in batch:
                    cursor = event["id"]
                    yield f"id: {cursor}\ndata: {json.dumps(event, ensure_ascii=False)}\n\n"
                job = await store.get(job_id.hex)
                if job["status"] in TERMINAL and len(batch) < 100:
                    break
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
    async def initial_artifact(job_id: UUID, filename: str):
        job = await require_job(job_id.hex)
        if filename not in {"model.glb", "layout.json"} or not (job.get("result") or {}).get("preview"):
            raise HTTPException(404, "三维初稿尚未准备好")
        path = settings.workspace(job_id.hex) / "initial" / filename
        if not path.is_file():
            raise HTTPException(404, "三维初稿文件不存在")
        return FileResponse(path, media_type="model/gltf-binary" if filename == "model.glb" else "application/json",
                            headers={"Cache-Control": "no-store"})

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

    if (ROOT / "dist" / "index.html").exists():
        app.mount("/", FrontendFiles(directory=ROOT / "dist", html=True), name="frontend")
    return app


app = create_app()
