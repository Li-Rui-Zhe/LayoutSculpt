"""Local optional CPU reconstruction, isolated from the workbench server."""

import asyncio
import hashlib
import logging
import os
import sys
from collections import OrderedDict
from importlib.util import find_spec
from pathlib import Path
from tempfile import TemporaryDirectory
from typing import Annotated, Literal

from fastapi import File, Form, HTTPException, Request, UploadFile
from fastapi.responses import Response

from .disconnect import while_connected


def available():
    return all(find_spec(name) is not None for name in ("pycolmap", "cv2", "scipy"))


async def reconstruct_locally(root, strategy):
    worker = Path(__file__).with_name("gaussian_reconstruction.py")
    env = dict(
        os.environ,
        OPENBLAS_NUM_THREADS="1",
        OMP_NUM_THREADS="4",
        VECLIB_MAXIMUM_THREADS="1",
    )
    process = await asyncio.create_subprocess_exec(
        sys.executable,
        str(worker),
        str(root),
        strategy,
        env=env,
        stdout=asyncio.subprocess.DEVNULL,
        stderr=asyncio.subprocess.DEVNULL,
    )
    try:
        async with asyncio.timeout(240):
            code = await process.wait()
    finally:
        if process.returncode is None:
            try:
                process.kill()
            except ProcessLookupError:
                pass
            await process.wait()
    if code != 0:
        diagnostic = root / "failure.txt"
        if diagnostic.exists():
            logging.getLogger(__name__).info(
                "COLMAP reconstruction: %s",
                diagnostic.read_text(encoding="utf-8")[:160],
            )
        raise HTTPException(422, "照片未能可靠对齐，已转为环拍轮廓重建")
    data = (root / "result.splat").read_bytes()
    return Response(
        data,
        media_type="application/octet-stream",
        headers={
            "X-Registered-Views": (root / "registered.txt").read_text(encoding="ascii"),
            "Cache-Control": "no-store",
        },
    )


def install_gaussian_routes(app):
    lock = asyncio.Lock()
    # Reuse camera calibration for the same frames when comparing refinement strategies.
    # Keep only sparse models in memory, never the source pictures.
    poses = OrderedDict()

    @app.get("/api/diy/gaussian/runtime")
    async def runtime():
        return {"available": available()}

    @app.post("/api/diy/gaussian/reconstruct")
    async def capture(
        request: Request,
        frames: Annotated[list[UploadFile], File()],
        strategy: Annotated[
            Literal["default", "structure", "recess", "texture"], Form()
        ] = "default",
    ):
        if not 8 <= len(frames) <= 48:
            raise HTTPException(422, "一圈需要 8 至 48 张照片")
        if not available():
            raise HTTPException(503, "当前环境未安装 COLMAP")
        if lock.locked():
            raise HTTPException(409, "本机正在处理另一组环拍")
        async with lock:
            with TemporaryDirectory(prefix="layoutsculpt-gaussian-") as directory:
                root = Path(directory)
                inputs = root / "inputs"
                inputs.mkdir()
                digest = hashlib.sha256()
                for index, frame in enumerate(frames):
                    data = await frame.read(8 * 1024 * 1024 + 1)
                    if not 0 < len(data) <= 8 * 1024 * 1024:
                        raise HTTPException(422, "单个环拍帧尺寸无效")
                    digest.update(len(data).to_bytes(8, "big"))
                    digest.update(data)
                    await asyncio.to_thread(
                        (inputs / f"{index:03}.frame").write_bytes, data
                    )
                key = digest.digest()
                cached = poses.get(key)
                folder = root / "poses"
                if cached is not None:
                    poses.move_to_end(key)
                    folder.mkdir()
                    for name, content in cached.items():
                        (folder / name).write_bytes(content)
                try:
                    result = await while_connected(
                        request, reconstruct_locally(root, strategy)
                    )
                    if cached is None:
                        paths = list(folder.glob("*.bin"))
                        if (
                            paths
                            and sum(path.stat().st_size for path in paths)
                            < 8 * 1024 * 1024
                        ):
                            poses[key] = {
                                path.name: path.read_bytes() for path in paths
                            }
                            if len(poses) > 3:
                                poses.popitem(last=False)
                    return result
                except TimeoutError as exc:
                    raise HTTPException(
                        408, "本机对齐超时，已转为环拍轮廓重建"
                    ) from exc
