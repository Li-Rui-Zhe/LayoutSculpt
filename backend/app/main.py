import asyncio
import warnings
from contextlib import AsyncExitStack, asynccontextmanager
from functools import partial
from io import BytesIO

from fastapi import FastAPI
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from langgraph.checkpoint.sqlite.aio import AsyncSqliteSaver
from PIL import Image, ImageOps, UnidentifiedImageError
from starlette.exceptions import HTTPException as StarletteHTTPException
from starlette.middleware.trustedhost import TrustedHostMiddleware

from .ai_cache import StageCache
from .ai_providers import AIClientRouter
from .api.ai import install_ai_routes
from .api.assets import install_asset_management_routes
from .api.history import install_job_pages, public_job
from .api.jobs import install_job_routes
from .api.maintenance import install_maintenance_routes
from .api.runtime import install_runtime_routes
from .api.runtime import resolve_model as resolve_options
from .codex import CodexClient
from .config import ROOT, Settings
from .data_maintenance import prepare_data
from .deliverables import install_delivery_routes
from .diy import DiyService, install_diy_routes
from .frontend_files import FrontendFiles
from .furniture_local import install_furniture_local
from .gaussian_refinement import install_gaussian_refinement
from .gaussian_routes import install_gaussian_routes
from .generation_errors import generation_validation_message
from .idempotency import install_idempotency
from .instance_lock import instance_lock
from .interior_image import install_interior_image_route
from .library import LibraryService, install_library_routes
from .local_review import install_local_review_routes
from .project_transfer import install_transfer_routes
from .public_errors import public_message
from .request_limits import RequestLimits
from .skills import SkillRegistry
from .store import Store
from .surface_ai import SurfaceGenerationService, install_surface_creation_routes
from .texture_assets import install_texture_routes
from .workflow import JobRunner, create_graph
from .workspace import initialize_workspace, install_workspace_routes

ALLOWED_ORIGINS = {
    "http://127.0.0.1:8000",
    "http://localhost:8000",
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
            # 注册收尾操作后再恢复任务，保证部分启动失败时也能释放已启动的服务。
            async with AsyncExitStack() as services:
                services.push_async_callback(codex.stop)
                services.push_async_callback(diy.close)
                services.push_async_callback(app.state.runner.close)
                services.push_async_callback(close_interior_images)
                services.push_async_callback(surfaces.close)
                services.push_async_callback(app.state.codex_installer.close)
                services.push_async_callback(app.state.codex_login.close)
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
                    await asyncio.gather(cache_task, return_exceptions=True)

    @asynccontextmanager
    async def lifespan(app):
        with instance_lock(settings.data_dir):
            await asyncio.to_thread(prepare_data, settings.data_dir)
            async with service_lifespan(app):
                yield

    app = FastAPI(title="LayoutSculpt户型工作台", version="2.1.0", lifespan=lifespan)

    @app.exception_handler(RequestValidationError)
    async def validation_error(request, exc):
        return JSONResponse(
            {"detail": generation_validation_message(exc.errors())}, status_code=422
        )

    @app.exception_handler(StarletteHTTPException)
    async def http_error(request, exc):
        detail = (
            public_message(exc.detail)
            if isinstance(exc.detail, str)
            else "请求参数无效，请检查后重试。"
        )
        return JSONResponse(
            {"detail": detail}, status_code=exc.status_code, headers=exc.headers
        )

    @app.exception_handler(Exception)
    async def unexpected_error(request, exc):
        import logging

        logging.getLogger(__name__).error(
            "请求失败 %s %s (%s)", request.method, request.url.path, type(exc).__name__
        )
        return JSONResponse(
            {"detail": "本地服务暂时无法完成此操作，请稍后重试；当前设计已保留。"},
            status_code=500,
        )

    app.state.store = store
    app.state.settings = settings
    app.state.ai_client = codex
    app.state.diy = diy
    app.state.surface_generations = surfaces
    install_ai_routes(app, settings, codex)
    install_maintenance_routes(app, settings)
    install_gaussian_routes(app)
    public = partial(public_job, settings)
    install_idempotency(app, store, public)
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
                {
                    "detail": "当前页面地址与服务配置不一致，保存或添加未执行。请保留当前编辑内容，从 http://127.0.0.1:8000 打开工作台；开发模式请统一 STUDIO_FRONTEND_PORT 并重启前后端。"
                },
                status_code=403,
            )
        return await call_next(request)

    install_runtime_routes(app, settings, codex, registry, allowed_origins)
    resolve_model = partial(resolve_options, settings, codex)
    install_gaussian_refinement(app, codex, resolve_model)
    install_workspace_routes(app, store, settings, library)
    install_local_review_routes(app, store, settings, codex, registry, resolve_model)
    resume_interior_images, close_interior_images = install_interior_image_route(
        app, codex, settings.data_dir
    )
    install_furniture_local(
        app, store, settings, codex, registry, resolve_model, library
    )
    install_texture_routes(app, settings)
    install_surface_creation_routes(app, settings, surfaces, resolve_model)
    install_delivery_routes(app, store, settings)
    install_transfer_routes(app, store, settings, public, normalize_image)
    install_diy_routes(app, diy, resolve_model)
    install_library_routes(app, library)
    install_asset_management_routes(app, library)
    install_job_pages(app, store, public)

    install_job_routes(
        app,
        settings=settings,
        store=store,
        library=library,
        public=public,
        normalize_image=normalize_image,
        resolve_model=resolve_model,
    )

    if (ROOT / "dist" / "index.html").exists():
        app.mount(
            "/", FrontendFiles(directory=ROOT / "dist", html=True), name="frontend"
        )
    return app


app = create_app()
