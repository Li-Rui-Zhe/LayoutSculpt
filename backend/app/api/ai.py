"""Local AI settings: credentials remain write-only; only a masked hint is returned."""

import asyncio
import os
import shutil
from pathlib import Path
from typing import Literal

from fastapi import UploadFile
from fastapi.responses import JSONResponse
from pydantic import BaseModel, ConfigDict, Field, SecretStr, field_validator

from .. import layoutlens_install as lens
from ..codex import CodexClient, CodexError
from ..codex_installer import CodexInstaller
from ..codex_login import CodexLogin
from ..codex_runtime import CodexRuntime, connection_message
from ..deepseek import DEEPSEEK_BASE
from ..provider_registry import PROVIDERS, ProviderId
from ..public_errors import ApiError, diagnostic
from ..runtime_downloads import InstallError


class ConnectionRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    provider: ProviderId
    api_key: SecretStr | None = None

    @field_validator("api_key")
    @classmethod
    def valid_key(cls, value):
        if value is None:
            return None
        key = value.get_secret_value().strip()
        if not key:
            return None
        if (
            not 8 <= len(key) <= 4096
            or not key.isascii()
            or any(c.isspace() or ord(c) < 32 for c in key)
        ):
            raise ValueError(diagnostic("credentialFormat"))
        return SecretStr(key)


class ModelConnection(ConnectionRequest):
    model: str | None = Field(default=None, max_length=160)


class SaveConnection(ModelConnection):
    revision: int = Field(ge=0)
    remove_key: bool = False


class InstallAction(BaseModel):
    model_config = ConfigDict(extra="forbid")
    action: Literal["install", "isolated", "rollback", "system"] = "install"


def install_ai_routes(app, settings, client):
    store = client.connections
    lock = asyncio.Lock()
    runtime = CodexRuntime(settings, client.local)
    app.state.codex_runtime = runtime
    installer = CodexInstaller(settings, runtime)
    app.state.codex_installer = installer
    login = CodexLogin(client.local)
    app.state.codex_login = login

    def public():
        try:
            secret = store.secret()
            has_key = bool(secret)
            warning = store.error
        except ValueError:
            secret = None
            has_key, warning = False, diagnostic("credentialMissing")
        return {
            "revision": store.data["revision"],
            "default_provider": store.data["default_provider"],
            "warning": warning,
            "warning_code": getattr(warning, "code", None),
            "codex": {
                "system_available": bool(shutil.which(settings.codex_command) or Path(settings.codex_command).is_file()),
                "environment": getattr(client.local, "environment_mode", "shared"),
                "managed": installer.snapshot()["managed"],
                "available": bool(
                    shutil.which(runtime.command) or Path(runtime.command).is_file()
                ),
                "connected": client.local.alive,
                "default_model": store.data.get("codex_model"),
                "runtime": runtime.snapshot(),
            },
            "deepseek": {
                "configured": has_key,
                "key_hint": ("•••• " + secret[-4:] if len(secret) > 8 else "••••••••") if secret else None,
                "base_url": DEEPSEEK_BASE,
                "default_model": store.data.get("deepseek_model"),
                "key_storage": "local_encrypted",
            },
        }

    async def checked(body):
        if PROVIDERS[body.provider]["connection"] == "runtime" and body.api_key:
            raise ApiError(422, "codexKey")
        try:
            async with asyncio.timeout(50):
                if PROVIDERS[body.provider]["connection"] == "runtime":
                    if isinstance(client.local, CodexClient):
                        result = await runtime.inspect()
                        if result["diagnostics"]["status"] != "ready":
                            raise CodexError(result["diagnostics"]["message"])
                    return await client.list_models(refresh=True, provider=body.provider)
                key = body.api_key.get_secret_value() if body.api_key else None
                return await client.adapter(body.provider).list_models(refresh=True, key=key)
        except TimeoutError:
            raise ApiError(504, "connectionTimeout") from None
        except CodexError as exc:
            raise ApiError(503, "modelsUnreadable", detail=exc) from None
        except Exception:  # noqa: BLE001 - never expose upstream exceptions or credential-bearing responses
            raise ApiError(503, "modelsUnreadable") from None

    @app.get("/api/ai/settings")
    async def get_settings():
        return JSONResponse(public(), headers={"Cache-Control": "no-store"})

    def layoutlens_status(action, upload=None):
        custom = bool(os.getenv("STUDIO_FLOORPLAN_MODEL"))
        state = {
            "version": None if custom else lens.VERSION,
            "download_url": None if custom else lens.URL,
            "size": lens.SIZE,
            "auto_install": lens.auto_install(),
        }
        try:
            lens.require_model(settings.data_dir, action=action, upload=upload)
            state.update(status="ready", **connection_message("lensReady"))
        except lens.LayoutLensIssue as issue:
            state.update(
                status=issue.code,
                **connection_message(issue.message.code, **issue.message.params),
            )
        return JSONResponse(state, headers={"Cache-Control": "no-store"})

    @app.get("/api/ai/layoutlens")
    def check_layoutlens():
        return layoutlens_status("check")

    @app.post("/api/ai/layoutlens/install")
    def install_layoutlens():
        return layoutlens_status("install")

    @app.post("/api/ai/layoutlens/import")
    def import_layoutlens(file: UploadFile):
        return layoutlens_status("import", file.file)

    @app.post("/api/ai/codex/check")
    async def check_codex():
        return await runtime.inspect()

    @app.get("/api/ai/codex/login")
    async def login_status():
        return JSONResponse(login.snapshot(), headers={"Cache-Control":"no-store"})

    @app.post("/api/ai/codex/login")
    async def login_start():
        try:
            return JSONResponse(await login.start(), headers={"Cache-Control":"no-store"})
        except CodexError as exc:
            raise ApiError(409, "loginUnavailable", detail=exc) from None

    @app.post("/api/ai/codex/login/cancel")
    async def login_cancel():
        return await login.cancel()

    @app.post("/api/ai/codex/reconnect")
    async def reconnect_codex():
        return await runtime.inspect(reconnect=True)

    @app.post("/api/ai/codex/updates")
    async def codex_updates():
        return await runtime.check_update()

    @app.get("/api/ai/codex/installation")
    async def get_installation():
        return installer.snapshot()

    @app.post("/api/ai/codex/install", status_code=202)
    async def install_codex(body: InstallAction):
        try:
            return await installer.start(body.action)
        except InstallError as exc:
            raise ApiError(409, "installUnavailable", detail=exc) from None

    @app.post("/api/ai/codex/install/cancel")
    async def cancel_installation():
        try:
            return await installer.cancel()
        except InstallError as exc:
            raise ApiError(409, "installUnavailable", detail=exc) from None

    @app.post("/api/ai/test")
    async def test_connection(body: ConnectionRequest):
        catalog = await checked(body)
        return {
            "provider": body.provider,
            "catalog": catalog,
            **connection_message("connectionTested", count=len(catalog["items"])),
        }

    @app.post("/api/ai/deepseek/test-model")
    async def test_deepseek_model(body: ModelConnection):
        if body.provider != "deepseek":
            raise ApiError(422, "chooseDeepSeek")
        key = body.api_key.get_secret_value() if body.api_key else None
        try:
            async with asyncio.timeout(50):
                model = await client.remote.test_model(body.model, key=key)
        except TimeoutError:
            raise ApiError(504, "modelTimeout") from None
        except CodexError as exc:
            raise ApiError(503, "modelTestFailed", detail=exc) from None
        except Exception:  # noqa: BLE001 - 上游异常可能含有凭据。
            raise ApiError(503, "modelTestFailed") from None
        return {"model": model}

    @app.post("/api/ai/settings")
    async def save_settings(body: SaveConnection):
        async with lock:
            catalog = None
            if body.revision != store.data["revision"]:
                raise ApiError(409, "settingsConflict")
            if body.remove_key:
                if body.api_key or body.provider != "codex":
                    raise ApiError(422, "switchCodex")
                store.save(provider="codex", remove=True)
            else:
                catalog = await checked(body)
                model = body.model or catalog["default_model"] or next((item["id"] for item in catalog["items"] if item.get("available") is not False), None)
                if not any(
                    item["id"] == model and item.get("available") is not False
                    for item in catalog["items"]
                ):
                    raise ApiError(422, "modelRemoved")
                secret = body.api_key.get_secret_value() if body.api_key else None
                try:
                    store.save(
                        provider=body.provider,
                        model=model.removeprefix(PROVIDERS[body.provider]["prefix"]),
                        secret=secret,
                    )
                except (ValueError, OSError):
                    raise ApiError(503, "connectionSave") from None
                # The directory was read before saving, so its old default may
                # differ from the model the user just chose. Return the committed
                # selection instead of silently resetting the settings form.
                catalog = {**catalog, "default_model": model, "configured_default": True}
            client.remote.catalog = None
            return JSONResponse({**public(), "catalog": catalog}, headers={"Cache-Control": "no-store"})
