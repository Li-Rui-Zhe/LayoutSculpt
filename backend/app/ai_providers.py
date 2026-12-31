"""One structured-design interface, with explicit, durable provider identities."""

import asyncio
import base64
import hashlib
import json
import os
import time
from contextlib import nullcontext
from uuid import uuid4

import httpx

from .ai_credentials import ConnectionStore
from .ai_failures import classify_ai_error
from .codex import CodexClient, CodexError
from .network import windows_system_proxies
from .public_errors import diagnostic, public_diagnostic
from .structured_ai import DESIGN_INSTRUCTIONS

DEEPSEEK_BASE = "https://api.deepseek.com"
DEEPSEEK_PREFIX = "deepseek::"
DEEPSEEK_ERRORS = {
    400: "deepseekRequest",
    401: "deepseekAuth",
    402: "deepseekBalance",
    403: "deepseekPermission",
    404: "deepseekModel",
    429: "deepseekLimit",
}


def model_provider(model):
    return "deepseek" if model and model.startswith(DEEPSEEK_PREFIX) else "codex"


class DeepSeekClient:
    def __init__(self, settings, connections):
        self.settings, self.connections = settings, connections
        self.transport = (
            None  # Dependency injection for contract tests, never a production mode.
        )
        self.catalog = None
        self.catalog_identity = None
        self.catalog_at = 0
        self.lock = asyncio.Lock()

    def key(self, candidate=None):
        try:
            key = candidate if candidate is not None else self.connections.secret()
        except ValueError as exc:
            message = public_diagnostic(exc) or diagnostic("credentialRead")
            raise CodexError(message, code="authentication") from None
        if not key:
            raise CodexError(diagnostic("deepseekConnect"), code="authentication")
        return key

    def identity(self, key=None):
        key = self.key(key)
        return hashlib.sha256((DEEPSEEK_BASE + "\0" + key).encode()).hexdigest()

    async def request(self, method, path, *, key, body=None, timeout=25):
        proxy = None
        if self.transport is None and not any(
            os.getenv(name)
            for name in ("HTTPS_PROXY", "https_proxy", "ALL_PROXY", "all_proxy")
        ):
            proxy = windows_system_proxies().get("HTTPS_PROXY")
        limited = isinstance(timeout, (int, float)) and timeout > 0
        try:
            async with (
                asyncio.timeout(timeout) if limited else nullcontext(),
                httpx.AsyncClient(
                    transport=self.transport,
                    proxy=proxy,
                    trust_env=self.transport is None,
                    timeout=httpx.Timeout(timeout, connect=15) if limited else httpx.Timeout(None, connect=15),
                    follow_redirects=False,
                ) as client,
                client.stream(
                    method,
                    DEEPSEEK_BASE + path,
                    headers={
                        "Authorization": "Bearer " + key,
                        "Accept": "application/json",
                    },
                    json=body,
                ) as response,
            ):
                if response.status_code >= 300:
                    code = DEEPSEEK_ERRORS.get(response.status_code, "deepseekUnavailable")
                    raise CodexError(
                        diagnostic(code),
                        http_status=response.status_code,
                        code="model_unavailable" if response.status_code == 404 else None,
                    )
                content = bytearray()
                async for chunk in response.aiter_bytes():
                    content.extend(chunk)
                    if len(content) > (8 * 1024 * 1024 if body else 256 * 1024):
                        raise CodexError(diagnostic("deepseekResponseSize"))
            result = json.loads(content)
            if not isinstance(result, dict):
                raise TypeError()
            return result
        except (TimeoutError, httpx.TimeoutException):
            raise CodexError(diagnostic("deepseekTimeout"), code="timeout") from None
        except (httpx.RequestError, httpx.InvalidURL):
            raise CodexError(diagnostic("deepseekNetwork"), code="connection_lost") from None
        except (ValueError, TypeError, UnicodeError):
            raise CodexError(diagnostic("deepseekFormat"), code="invalid_result") from None

    async def list_models(self, refresh=False, *, key=None):
        secret = self.key(key)
        identity = self.identity(secret)
        async with self.lock:
            if (
                not refresh
                and self.catalog
                and self.catalog_identity == identity
                and time.monotonic() - self.catalog_at < 120
            ):
                return self.catalog
            result = await self.request("GET", "/models", key=secret)
            items = []
            for item in result.get("data", [])[:200]:
                identifier = item.get("id")
                if (
                    not isinstance(identifier, str)
                    or not identifier.strip()
                    or len(identifier) > 140
                ):
                    continue
                if secret in identifier or secret in str(item.get("name", "")):
                    continue
                levels = item.get("effort", {}).get("supported_levels", [])
                levels = [
                    v for v in levels if v in {"low", "medium", "high", "xhigh", "max"}
                ]
                efforts = ["none", *dict.fromkeys(levels)] if levels else []
                default = item.get("effort", {}).get("default_level")
                modalities = item.get("input_modalities", [])
                items.append(
                    {
                        "id": DEEPSEEK_PREFIX + identifier,
                        "name": item.get("name") or identifier,
                        "provider": "deepseek",
                        "source": "deepseek_api",
                        "available": True,
                        "supports_image": "image" in modalities,
                        "max_output_tokens": min(65536, item["max_output_tokens"])
                        if isinstance(item.get("max_output_tokens"), int)
                        and item["max_output_tokens"] > 0
                        else 8192,
                        "efforts": efforts,
                        "default_effort": default
                        if default in efforts
                        else (efforts[0] if efforts else None),
                    }
                )
            if not items:
                raise CodexError(diagnostic("deepseekEmpty"), code="model_unavailable")
            preferred = DEEPSEEK_PREFIX + (
                self.connections.data.get("deepseek_model") or ""
            )
            catalog = {
                "provider": "deepseek",
                "configured_default": any(i["id"] == preferred for i in items),
                "default_model": next(
                    (i["id"] for i in items if i["id"] == preferred), items[0]["id"]
                ),
                "items": items,
            }
            self.catalog, self.catalog_identity, self.catalog_at = (
                catalog,
                identity,
                time.monotonic(),
            )
            return catalog

    async def test_model(self, model=None, *, key=None):
        secret = self.key(key)
        catalog = await self.list_models(key=secret)
        model = model or catalog["default_model"]
        if not any(item["id"] == model for item in catalog["items"]):
            raise CodexError(diagnostic("deepseekModel"), code="model_unavailable")
        result = await self.request(
            "POST",
            "/chat/completions",
            key=secret,
            body={
                "model": model.removeprefix(DEEPSEEK_PREFIX),
                "messages": [{"role": "user", "content": "Reply only with OK."}],
                "thinking": {"type": "disabled"},
                "max_tokens": 16,
                "stream": False,
            },
        )
        try:
            choice = result["choices"][0]
            content = choice["message"]["content"]
            if (
                choice["finish_reason"] == "stop"
                and isinstance(content, str)
                and content.strip()
            ):
                return model
        except (KeyError, IndexError, TypeError):
            pass
        raise CodexError(diagnostic("deepseekText"), code="empty_response")

    async def generate(
        self,
        *,
        image,
        reference_images=None,
        prompt,
        instructions,
        schema,
        model,
        reasoning_effort=None,
        on_event=None,
        **_,
    ):
        # A running request keeps its original connection, even if settings change.
        key = self.key()
        catalog = await self.list_models(key=key)
        item = next((item for item in catalog["items"] if item["id"] == model), None)
        if not item:
            raise CodexError(diagnostic("deepseekModel"), code="model_unavailable")
        if image and not item["supports_image"]:
            raise CodexError(diagnostic("deepseekVision"), code="model_unavailable")
        if reasoning_effort and reasoning_effort not in item["efforts"]:
            raise CodexError(diagnostic("deepseekReasoning"), code="invalid_request")
        content = prompt
        images = ([image] if image else []) + list(reference_images or [])
        if images:
            if len(images) > 4 or not item["supports_image"]:
                raise CodexError(diagnostic("deepseekImageCount"), code="invalid_request")
            content = [{"type": "text", "text": prompt}]
            total = 0
            for path in images:
                data = await asyncio.to_thread(path.read_bytes)
                total += len(data)
                if len(data) > 20 * 1024 * 1024 or total > 24 * 1024 * 1024:
                    raise CodexError(diagnostic("deepseekImageSize"))
                content.append({"type": "image_url", "image_url": {
                    "url": "data:image/png;base64," + base64.b64encode(data).decode("ascii"),
                    "detail": "original",
                }})
        body = {
            "model": model[len(DEEPSEEK_PREFIX) :],
            "messages": [
                {
                    "role": "system",
                    "content": f"{DESIGN_INSTRUCTIONS}\n{instructions}\nJSON Schema:\n"
                    + json.dumps(schema, ensure_ascii=False),
                },
                {"role": "user", "content": content},
            ],
            "response_format": {"type": "json_object"},
            "max_tokens": item["max_output_tokens"],
            "stream": False,
        }
        if reasoning_effort:
            body["reasoning_effort"] = reasoning_effort
        if on_event:
            await on_event(
                {
                    "type": "thread",
                    "thread_id": "deepseek-" + uuid4().hex,
                    "model": model,
                }
            )
            await on_event({"type": "analysis_started"})
        result = await self.request(
            "POST",
            "/chat/completions",
            key=key,
            body=body,
            timeout=self.settings.codex_timeout,
        )
        try:
            choice = result["choices"][0]
            if choice["finish_reason"] != "stop":
                raise CodexError(diagnostic("deepseekTruncated"), code="invalid_result")
            text = choice["message"]["content"]
            if not isinstance(text, str):
                raise TypeError()
        except (KeyError, IndexError, TypeError):
            raise CodexError(diagnostic("deepseekIncomplete"), code="invalid_result") from None
        if on_event:
            await on_event({"type": "output_started"})
        return text


class AIClientRouter:
    def __init__(self, settings, local):
        self.local = local
        self.connections = ConnectionStore(settings.data_dir)
        self.remote = DeepSeekClient(settings, self.connections)

    @property
    def alive(self):
        return self.local.alive

    @property
    def cache_identity(self):
        try:
            remote = (
                self.remote.identity() if self.connections.data.get("secret") else None
            )
        except CodexError:
            remote = "unavailable"
        return hashlib.sha256(
            json.dumps([getattr(self.local, "cache_identity", None), remote]).encode()
        ).hexdigest()

    def cache_ready(self, model):
        return (
            model_provider(model) == "deepseek"
            or not isinstance(self.local, CodexClient)
            or self.local.cache_ready(model)
        )

    async def ensure_started(self):
        await self.local.ensure_started()

    async def stop(self):
        await self.local.stop()

    async def list_models(self, refresh=False, provider=None):
        provider = provider or self.connections.data["default_provider"]
        if provider == "deepseek":
            return await self.remote.list_models(refresh=refresh)
        if provider != "codex":
            raise CodexError(diagnostic("providerChoice"))
        for attempt in range(2):
            try:
                catalog = await self.local.list_models(refresh=refresh or bool(attempt))
                break
            except (CodexError, ConnectionError, OSError) as exc:
                if attempt or classify_ai_error(exc)["code"] not in {
                    "connection_lost",
                    "service_unavailable",
                }:
                    raise
                # Metadata reads are safe to repeat; inference is never replayed here.
                await asyncio.sleep(0.3)
        preferred = self.connections.data.get("codex_model")
        if preferred and any(
            i["id"] == preferred and i.get("available") is not False
            for i in catalog["items"]
        ):
            catalog = {**catalog, "default_model": preferred}
        return {
            **catalog,
            "provider": "codex",
            "configured_default": bool(
                preferred and preferred == catalog["default_model"]
            ),
        }

    async def generate(self, **kwargs):
        # Unprefixed and historical requests always remain on local Codex.
        client = (
            self.remote
            if model_provider(kwargs.get("model")) == "deepseek"
            else self.local
        )
        return await client.generate(**kwargs)
