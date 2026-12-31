"""Local optional CPU reconstruction, isolated from the workbench server."""

import asyncio
import hashlib
import logging
import os
import re
import sys
from collections import OrderedDict
from contextlib import asynccontextmanager
from importlib.util import find_spec
from pathlib import Path
from tempfile import TemporaryDirectory
from typing import Annotated, Literal
from uuid import UUID

from fastapi import File, Form, Request, UploadFile
from fastapi.responses import Response

from .disconnect import while_connected
from .public_errors import ApiError

PHOTO_PROGRESS = re.compile(
    rb"(segment|load|shape|coarse|detail|mesh|color|finish) (\d{1,9}) (\d{1,9})"
)


def available():
    return all(find_spec(name) is not None for name in ("pycolmap", "cv2", "scipy"))


@asynccontextmanager
async def reserve_worker(lock):
    # Allow a just-cancelled upload to disconnect and reap its CPU process.
    try:
        async with asyncio.timeout(1):
            await lock.acquire()
    except TimeoutError as exc:
        raise ApiError(409, "reconstructionBusy") from exc
    try:
        yield
    finally:
        lock.release()


async def run_worker(root, filename, *args, progress=None):
    worker = Path(__file__).with_name(filename)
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
        *args,
        env=env,
        stdout=asyncio.subprocess.PIPE
        if progress is not None
        else asyncio.subprocess.DEVNULL,
        stderr=asyncio.subprocess.DEVNULL,
    )
    try:
        async with asyncio.timeout(480):
            if process.stdout is not None:
                async for line in process.stdout:
                    match = PHOTO_PROGRESS.fullmatch(line.strip())
                    if not match:
                        continue
                    stage, completed, total = match.groups()
                    progress.update(
                        stage=stage.decode(), completed=int(completed), total=int(total)
                    )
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
                "Gaussian reconstruction: %s",
                diagnostic.read_text(encoding="utf-8")[:160],
            )
        if filename == "gaussian_single.py":
            if code == 2:
                raise ApiError(422, "singlePhotoBackground")
            raise ApiError(503, "singlePhotoFailed")
        raise ApiError(422, "alignmentFailed")


async def reconstruct_locally(root, strategy):
    await run_worker(root, "gaussian_reconstruction.py", strategy)
    data = (root / "result.splat").read_bytes()
    return Response(
        data,
        media_type="application/octet-stream",
        headers={
            "X-Registered-Views": (root / "registered.txt").read_text(encoding="ascii"),
            "Cache-Control": "no-store",
        },
    )


def single_available():
    folder = (
        Path(os.getenv("STUDIO_DATA_DIR", Path(__file__).resolve().parents[2] / "data"))
        / "furniture-model"
    )
    modules = ("cv2", "scipy", "onnxruntime", "skimage")
    return all(find_spec(name) is not None for name in modules) and all(
        (folder / name).is_file()
        for name in ("triplane.onnx", "triplane.onnx_data", "nerf.onnx")
    )


def install_gaussian_routes(app):
    lock = asyncio.Lock()
    active_photos = {}
    # Reuse camera calibration for the same frames when comparing refinement strategies.
    # Keep only sparse models in memory, never the source pictures.
    poses = OrderedDict()

    @app.get("/api/diy/gaussian/runtime")
    async def runtime():
        return {"available": available()}

    @app.get("/api/diy/gaussian/single/progress/{progress_id}")
    async def photo_progress(progress_id: UUID, response: Response):
        response.headers["Cache-Control"] = "no-store"
        active = active_photos.get(progress_id)
        return active[0] if active else {"stage": "pending"}

    @app.post("/api/diy/gaussian/single/cancel/{progress_id}", status_code=204)
    async def cancel_photo(progress_id: UUID):
        # Some browsers keep the POST connection open after aborting fetch.
        active = active_photos.get(progress_id)
        if active:
            active[1].cancel()

    @app.post("/api/diy/gaussian/single")
    async def single(
        request: Request,
        photo: Annotated[UploadFile, File()],
        progress_id: Annotated[UUID | None, Form()] = None,
    ):
        if not single_available():
            raise ApiError(503, "singlePhotoMissing")
        async with reserve_worker(lock):
            data = await photo.read(20 * 1024 * 1024 + 1)
            if not 0 < len(data) <= 20 * 1024 * 1024:
                raise ApiError(422, "singlePhotoLimit")
            with TemporaryDirectory(prefix="layoutsculpt-single-") as directory:
                root = Path(directory)
                await asyncio.to_thread((root / "input.frame").write_bytes, data)
                progress = {"stage": "prepare"} if progress_id else None
                worker = run_worker(root, "gaussian_single.py", progress=progress)
                task = asyncio.create_task(while_connected(request, worker))
                if progress_id is not None:
                    active_photos[progress_id] = (progress, task)
                try:
                    await task
                except asyncio.CancelledError as exc:
                    raise ApiError(499, "singlePhotoCancelled") from exc
                except TimeoutError as exc:
                    raise ApiError(408, "singlePhotoTimeout") from exc
                finally:
                    active_photos.pop(progress_id, None)
                # Mesh indices reference the very same vertices as the SPLAT rows.
                splats = (root / "result.splat").read_bytes()
                faces = (root / "faces.bin").read_bytes()
                return Response(
                    splats + faces,
                    media_type="application/octet-stream",
                    headers={
                        "X-Splat-Count": str(len(splats) // 32),
                        "Cache-Control": "no-store",
                    },
                )

    @app.post("/api/diy/gaussian/reconstruct")
    async def capture(
        request: Request,
        frames: Annotated[list[UploadFile], File()],
        strategy: Annotated[
            Literal["default", "structure", "recess", "texture"], Form()
        ] = "default",
    ):
        if not 8 <= len(frames) <= 48:
            raise ApiError(422, "orbitCount")
        if not available():
            raise ApiError(503, "colmapMissing")
        async with reserve_worker(lock):
            with TemporaryDirectory(prefix="layoutsculpt-gaussian-") as directory:
                root = Path(directory)
                inputs = root / "inputs"
                inputs.mkdir()
                digest = hashlib.sha256()
                for index, frame in enumerate(frames):
                    data = await frame.read(8 * 1024 * 1024 + 1)
                    if not 0 < len(data) <= 8 * 1024 * 1024:
                        raise ApiError(422, "orbitFrame")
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
                    raise ApiError(408, "alignmentTimeout") from exc
