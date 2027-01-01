"""工作台状态、资源可用性与生成参数验证。"""

import asyncio
import json
import shutil
from pathlib import Path

from fastapi import HTTPException
from fastapi.responses import JSONResponse

from ..codex import CodexError
from ..provider_registry import PROVIDERS, model_provider
from ..public_errors import ApiError
from ..runtime_identity import instance_id, project_id


def read_furniture_catalog(settings):
    try:
        data = json.loads(settings.furniture_catalog.read_text(encoding="utf-8"))
        root = settings.furniture_catalog.resolve().parent
        for key in ["version", "license", "items"]:
            if key not in data:
                raise ValueError("Incomplete asset index")
        if not data["items"] or any(
            not (root / "glb" / f"{item['kind']}.glb").is_file()
            for item in data["items"]
        ):
            raise ValueError("Missing furniture GLB assets")
        return data
    except (OSError, ValueError, KeyError, TypeError) as exc:
        raise ApiError(503, "libraryUnavailable") from exc


async def model_catalog(codex, refresh: bool = False, provider: str | None = None):
    try:
        return await codex.list_models(refresh=refresh, provider=provider)
    except CodexError as exc:
        raise ApiError(503, "modelsFailed", detail=exc) from None
    except Exception:  # noqa: BLE001 — 模型适配器异常不能将上游响应暴露给前端。
        raise ApiError(503, "modelsFailed") from None


async def resolve_model(settings, codex, options, require_image=True):
    try:
        provider = model_provider(options.model) if options.model else None
    except CodexError:
        raise ApiError(422, "providerChoice") from None
    catalog = await model_catalog(codex, provider=provider)
    selected = options.model or catalog["default_model"]
    item = next((m for m in catalog["items"] if m["id"] == selected), None)
    if not item:
        raise ApiError(422, "modelUnavailable")
    if item.get("available") is False:
        raise ApiError(422, "modelUnavailable", detail=item.get("unavailable_reason"))
    if require_image and item["supports_image"] is False:
        raise ApiError(422, "visionRequired")
    options.model = selected
    if options.reasoning_effort and options.reasoning_effort not in item["efforts"]:
        raise ApiError(422, "reasoningUnsupported")
    effort = options.reasoning_effort or settings.codex_effort
    options.reasoning_effort = (
        effort if effort in item["efforts"] else item["default_effort"]
    )
    return options


def install_runtime_routes(app, settings, codex, registry, allowed_origins):
    @app.get("/api/client-access")
    async def client_access(origin: str = ""):
        # Read-only identification. The middleware still authorizes every write.
        return JSONResponse(
            {
                "application": "layoutsculpt",
                "protocol": 1,
                "project_id": project_id(),
                "instance_id": instance_id(settings),
                "origin": origin,
                "write_allowed": origin in allowed_origins,
            },
            headers={"Cache-Control": "no-store"},
        )

    @app.get("/api/health")
    async def health():
        try:
            assets = await asyncio.to_thread(read_furniture_catalog, settings)
            asset_status = {
                "available": True,
                "version": assets["version"],
                "count": len(assets["items"]),
            }
        except HTTPException:
            asset_status = {"available": False}
        return {
            "status": "ok",
            "api_version": app.version,
            "capabilities": [
                "custom_style",
                "project_restore",
                "atomic_creation",
                "surface_model_selection",
                "ai_provider_selection",
                "architecture_openings",
                "evidence_recognition",
                "panorama_pitch",
            ],
            "codex": {
                "available": bool(
                    shutil.which(
                        getattr(codex.local, "command", settings.codex_command)
                    )
                    or Path(
                        getattr(codex.local, "command", settings.codex_command)
                    ).is_file()
                ),
                "connected": codex.alive,
                "model": settings.codex_model or None,
            },
            "ai": {
                "provider": codex.connections.data["default_provider"],
                "deepseek_configured": bool(codex.connections.data.get("secret"))
                and not codex.connections.error,
            },
            "model_builder": {"available": True, "engine": "trimesh"},
            "furniture_library": asset_status,
            "architecture": ["React", "FastAPI", "Pydantic", "LangGraph", "SQLite"],
            "skills": registry.list(),
        }

    @app.post("/api/runtime/check")
    async def check_runtime():
        try:
            provider = codex.connections.data["default_provider"]
            if PROVIDERS[provider]["connection"] != "runtime":
                await codex.list_models(provider=provider)
            else:
                await codex.ensure_started()
        except Exception as exc:
            raise ApiError(503, "restartUnavailable", detail=exc) from exc
        return await health()

    @app.get("/api/skills")
    async def skills():
        return {"items": registry.list()}

    @app.get("/api/furniture")
    async def furniture_catalog():
        data = await asyncio.to_thread(read_furniture_catalog, settings)
        return {key: data[key] for key in ["version", "license", "items"]}

    @app.get("/api/models")
    async def models(refresh: bool = False, provider: str | None = None):
        return await model_catalog(codex, refresh, provider)
