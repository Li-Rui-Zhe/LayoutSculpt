"""Provider identifiers and model routing shared by API, recognition and settings."""

import json
from pathlib import Path
from typing import Literal, Protocol

from .codex import CodexError
from .public_errors import diagnostic

PROVIDERS = json.loads(
    (Path(__file__).resolve().parents[2] / "shared/ai-providers.json").read_text(
        encoding="utf-8"
    )
)
ProviderId = Literal[tuple(PROVIDERS)]
_PREFIXES = {spec["prefix"]: name for name, spec in PROVIDERS.items()}
if len(_PREFIXES) != len(PROVIDERS) or "" not in _PREFIXES:
    raise ValueError("Provider prefixes must be unique with one unprefixed default")


class DesignProvider(Protocol):
    async def generate(self, **kwargs) -> str: ...
    async def list_models(self, refresh: bool = False) -> dict: ...


def model_provider(model: str | None) -> ProviderId:
    namespace, separator, _ = (model or "").partition("::")
    prefix = namespace + separator if separator else ""
    if prefix not in _PREFIXES:
        raise CodexError(diagnostic("providerChoice"))
    return _PREFIXES[prefix]


def needs_local_geometry(provider: ProviderId) -> bool:
    return PROVIDERS[provider]["geometry"] == "local"
