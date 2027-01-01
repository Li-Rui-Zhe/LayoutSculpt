"""Regression tests for the shared registries and independent image queue."""

import asyncio
from types import SimpleNamespace
from unittest.mock import AsyncMock

import pytest
from fastapi import Request

from backend.app.api.runtime import resolve_model
from backend.app.codex import CodexError
from backend.app.interior_image_gallery import InteriorImageGallery
from backend.app.interior_queue import InteriorQueue
from backend.app.languages import DEFAULT_LANGUAGE, LANGUAGES
from backend.app.provider_registry import PROVIDERS, model_provider
from backend.app.public_errors import ApiError
from backend.app.report_labels import REPORT_LABELS
from backend.app.skills import language_instruction, request_language


def test_language_metadata_drives_request_prompt_and_report():
    assert DEFAULT_LANGUAGE in LANGUAGES
    for code, spec in LANGUAGES.items():
        request = Request(
            {"type": "http", "headers": [(b"accept-language", spec["tag"].encode())]}
        )
        assert request_language(request) == code
        assert spec["promptName"] in language_instruction(code)
        assert REPORT_LABELS[code].keys() == REPORT_LABELS[DEFAULT_LANGUAGE].keys()


def test_model_namespace_round_trip():
    for provider, spec in PROVIDERS.items():
        assert model_provider(spec["prefix"] + "fixture") == provider
    with pytest.raises(CodexError):
        model_provider("unknown::model")


@pytest.mark.asyncio
async def test_unregistered_provider_does_not_send_to_default_client():
    client = SimpleNamespace(list_models=AsyncMock())
    with pytest.raises(ApiError) as error:
        await resolve_model(None, client, SimpleNamespace(model="unknown::model"))
    assert error.value.status_code == 422
    client.list_models.assert_not_called()


@pytest.mark.asyncio
async def test_queue_runs_without_http_and_rejects_overlapping_single_requests(
    tmp_path,
):
    started = asyncio.Event()
    cancelled = asyncio.Event()

    async def render(record, view, guide):
        started.set()
        try:
            await asyncio.Event().wait()
        finally:
            cancelled.set()

    queue = InteriorQueue(InteriorImageGallery(tmp_path), render)
    try:
        await queue.submit("test", b"view", {}, None)
        await asyncio.wait_for(started.wait(), 2)
        revision, items, pause = await queue.snapshot("")
        assert len(items) == 1 and pause is None
        assert await queue.snapshot(revision) is None
        with pytest.raises(ApiError) as error:
            await queue.submit("duplicate", b"view", {}, None)
        assert error.value.code == "renderBusy"
    finally:
        await queue.close()
    assert cancelled.is_set()
