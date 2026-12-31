"""Isolated browser acceptance server; never uses the user's job database."""
import asyncio
import os
from dataclasses import replace
from pathlib import Path

from backend.app import main
from backend.app.config import ROOT, Settings
from backend.tests.test_workflow import FakeCodex

data_dir = Path(os.getenv("STUDIO_TEST_DATA", str(ROOT / "data" / "prelaunch-browser")))


class BrowserCodex(FakeCodex):
    async def generate(self, **kwargs):
        if kwargs["schema"]["title"] in {"Furnishing", "FurnishingPlan"}:
            # 渐进验收读取真实初稿后再释放模拟规划，避免与建模器冷启动竞速。
            gate = data_dir / "wait-for-preview"
            async with asyncio.timeout(125):
                while gate.exists():
                    await asyncio.sleep(0.1)
        return await super().generate(**kwargs)


main.ALLOWED_ORIGINS.add(f"http://127.0.0.1:{int(os.getenv('STUDIO_TEST_PORT', '8011'))}")
app = main.create_app(
    replace(Settings(), data_dir=data_dir, ai_cache_enabled=False),
    client=BrowserCodex(delay=0.15),
)
