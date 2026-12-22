"""工作台状态、资源可用性与生成参数验证。"""

import asyncio
import json
import shutil
from pathlib import Path

from fastapi import HTTPException
from fastapi.responses import JSONResponse

from ..ai_providers import model_provider
from ..codex import CodexError
from ..runtime_identity import instance_id, project_id


def read_furniture_catalog(settings):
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
    except (OSError, ValueError, KeyError, TypeError) as exc:
        raise HTTPException(
            503,
            "家具 GLB 资产库不可用，请检查 assets/furniture/glb",
        ) from exc


async def model_catalog(codex, refresh: bool = False, provider: str | None = None):
    try:
        return await codex.list_models(refresh=refresh, provider=provider)
    except CodexError as exc:
        raise HTTPException(503, str(exc)) from None
    except Exception:  # noqa: BLE001 — 模型适配器异常不能将上游响应暴露给前端。
        raise HTTPException(
            503, "无法读取模型，请在 AI 接入中检查连接后重试。"
        ) from None


async def resolve_model(settings, codex, options, require_image=True):
    catalog = await model_catalog(
        codex, provider=model_provider(options.model) if options.model else None
    )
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
        raise HTTPException(422, "所选模型不支持该推理强度，请刷新模型列表后重新选择")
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
            "api_version": "2.1.0",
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
                "model": settings.codex_model or "使用本地 Codex 配置",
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
        data = await asyncio.to_thread(read_furniture_catalog, settings)
        return {key: data[key] for key in ["version", "license", "items"]}

    @app.get("/api/models")
    async def models(refresh: bool = False, provider: str | None = None):
        return await model_catalog(codex, refresh, provider)
