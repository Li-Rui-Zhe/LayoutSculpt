import asyncio

from backend.app.config import Settings
from backend.app.timeouts import timeout_scope


def test_non_positive_timeout_does_not_expire():
    async def main():
        async with timeout_scope(0, -1, None):
            await asyncio.sleep(0.05)

    asyncio.run(main())


def test_positive_timeout_still_expires():
    async def main():
        with_timeout = False
        try:
            async with timeout_scope(0.01, 5):
                await asyncio.sleep(0.2)
        except TimeoutError:
            with_timeout = True
        assert with_timeout

    asyncio.run(main())


def test_default_stage_budget_is_thirty_minutes(monkeypatch):
    monkeypatch.delenv("CODEX_TIMEOUT_SECONDS", raising=False)
    assert Settings().codex_timeout == 1800
