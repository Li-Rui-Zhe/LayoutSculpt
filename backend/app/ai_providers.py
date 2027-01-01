"""One structured-design interface, with explicit, durable provider identities."""

import asyncio
import hashlib
import json

from .ai_credentials import ConnectionStore
from .ai_failures import classify_ai_error
from .codex import CodexClient, CodexError
from .deepseek import DeepSeekClient
from .provider_registry import PROVIDERS, DesignProvider, model_provider
from .public_errors import diagnostic


class AIClientRouter:
    def __init__(self, settings, local):
        self.local = local
        self.connections = ConnectionStore(settings.data_dir)
        self.providers: dict[str, DesignProvider] = {
            "codex": local,
            "deepseek": DeepSeekClient(settings, self.connections),
        }
        if self.providers.keys() != PROVIDERS.keys():
            raise ValueError("Missing design provider adapter")

    @property
    def remote(self):
        return self.providers["deepseek"]

    def adapter(self, provider):
        if provider not in self.providers:
            raise CodexError(diagnostic("providerChoice"))
        return self.providers[provider]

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
            self.adapter(model_provider(model)) is not self.local
            or not isinstance(self.local, CodexClient)
            or self.local.cache_ready(model)
        )

    async def ensure_started(self):
        await self.local.ensure_started()

    async def stop(self):
        await self.local.stop()

    async def list_models(self, refresh=False, provider=None):
        provider = provider or self.connections.data["default_provider"]
        adapter = self.adapter(provider)
        if adapter is not self.local:
            return await adapter.list_models(refresh=refresh)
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
        client = self.adapter(model_provider(kwargs.get("model")))
        return await client.generate(**kwargs)
