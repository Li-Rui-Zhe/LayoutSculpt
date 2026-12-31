"""Prepare the pinned LayoutLens release locally, outside the application venv."""

import asyncio
import base64
import hashlib
import logging
import os
import shutil
import subprocess
import sys
import threading
from pathlib import Path
from tempfile import TemporaryDirectory
from uuid import uuid4

import httpx

from .network import windows_system_proxies
from .public_errors import diagnostic
from .runtime_downloads import Downloads, InstallError

VERSION = "v0.2.0"
URL = f"https://github.com/Li-Rui-Zhe/LayoutLens/releases/download/{VERSION}/LayoutLens.onnx"
SHA256 = "377f3bbbb1006da8682826688d0b569e9f1fbcaab422a961282faf4c54486884"
SIZE = 97_740_255
REQUIREMENTS = Path(__file__).resolve().parents[1] / "requirements-floorplan.txt"
LOGGER = logging.getLogger(__name__)
_INSTALL_LOCK = threading.Lock()


class LayoutLensIssue(Exception):
    """Only expose curated messages to the job timeline and the local settings page."""

    def __init__(self, code, message_code, **params):
        self.code = code
        self.message = diagnostic(message_code, **params)
        super().__init__(self.message)


def configuration(data_dir):
    model = Path(
        os.getenv("STUDIO_FLOORPLAN_MODEL")
        or data_dir / "floorplan-model" / "LayoutLens.onnx"
    )
    executable = (
        data_dir
        / "floorplan-runtime"
        / ("Scripts/python.exe" if os.name == "nt" else "bin/python")
    )
    return model, os.getenv("STUDIO_FLOORPLAN_PYTHON") or str(executable)


def verified(model):
    if not model.is_file() or model.stat().st_size != SIZE:
        return False
    with model.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest() == SHA256


async def download_model(model):
    async def progress(count, total):
        if count == total:
            LOGGER.info("LayoutLens downloaded. Verifying checksum.")

    model.parent.mkdir(parents=True, exist_ok=True)
    integrity = "sha256-" + base64.b64encode(bytes.fromhex(SHA256)).decode()
    with TemporaryDirectory(dir=model.parent) as scratch:
        downloads = Downloads(
            scratch, hosts={"github.com", "release-assets.githubusercontent.com"}
        )
        async with asyncio.timeout(180):
            asset = await downloads.archive(URL, integrity, progress, limit=SIZE)
        if asset.stat().st_size != SIZE:
            raise InstallError("lensSize")
        _replace_model(asset, model)


def _replace_model(asset, model):
    # The old default location may contain a user's own fine-tuned model.
    if model.is_file():
        backup = model.with_suffix(f".{uuid4().hex}.bak")
        shutil.copy2(model, backup)
        LOGGER.warning("Previous model backed up to %s", backup)
    asset.replace(model)


def _import_model(upload, model):
    model.parent.mkdir(parents=True, exist_ok=True)
    with TemporaryDirectory(dir=model.parent) as scratch:
        asset = Path(scratch) / "LayoutLens.onnx"
        with asset.open("wb") as output:
            shutil.copyfileobj(upload, output, length=1024 * 1024)
        if not verified(asset):
            raise LayoutLensIssue("invalid", "lensUpload", version=VERSION)
        if not verified(model):
            _replace_model(asset, model)


def _run(command, timeout):
    subprocess.run(
        command,
        check=True,
        timeout=timeout,
        capture_output=True,
        env={**windows_system_proxies(), **os.environ},
        creationflags=subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0,
    )


def _ready(python):
    try:
        _run([python, "-c", "import onnxruntime, numpy, PIL.Image"], 15)
        return True
    except (OSError, subprocess.SubprocessError):
        return False


def _launcher():
    if sys.version_info[:2] == (3, 13):
        return [sys.executable]
    launcher = shutil.which("python3.13")
    if launcher:
        return [launcher]
    if os.name == "nt" and shutil.which("py"):
        try:
            _run(["py", "-3.13", "--version"], 10)
            return ["py", "-3.13"]
        except (OSError, subprocess.SubprocessError):
            pass
    if sys.version_info >= (3, 15) and os.name != "nt":
        # Desktop launchers may not inherit the PATH of a uv-managed Python.
        for binary in (Path.home() / ".local/share/uv/python").glob(
            "cpython-3.13-*/bin/python3.13"
        ):
            if binary.is_file():
                return [str(binary)]
    return [sys.executable]


def install_runtime(python):
    root = Path(python).parents[1]
    if not Path(python).is_file():
        _run([*_launcher(), "-m", "venv", str(root)], 60)
    if not (root / "pyvenv.cfg").is_file():
        raise InstallError("lensEnvironment")
    _run(
        [
            python,
            "-m",
            "pip",
            "--disable-pip-version-check",
            "install",
            "--only-binary=:all:",
            "--retries",
            "1",
            "-r",
            str(REQUIREMENTS),
        ],
        180,
    )
    if not _ready(python):
        raise InstallError("lensVerify")


def auto_install():
    return os.getenv("STUDIO_FLOORPLAN_AUTO_INSTALL", "1").lower() not in {
        "0",
        "false",
        "off",
    }


def needs_download(data_dir):
    if not auto_install() or os.getenv("STUDIO_FLOORPLAN_MODEL"):
        return False
    model, _ = configuration(data_dir)
    return not model.is_file()


def _resolve_model(model, *, install, upload):
    if os.getenv("STUDIO_FLOORPLAN_MODEL"):
        if (
            upload is not None
            or model.name.lower() == "structure.onnx"
            or not model.is_file()
        ):
            raise LayoutLensIssue("custom", "lensCustom")
        return
    if upload is not None:
        _import_model(upload, model)
        return
    if verified(model):
        return
    if not install:
        if model.is_file():
            raise LayoutLensIssue("invalid", "lensInvalid", version=VERSION)
        raise LayoutLensIssue("missing", "lensMissing")
    try:
        LOGGER.info("Downloading LayoutLens %s", VERSION)
        asyncio.run(download_model(model))
    except (
        httpx.HTTPError,
        httpx.InvalidURL,
        TimeoutError,
        ImportError,
        ValueError,
    ) as exc:
        raise LayoutLensIssue("network", "lensNetwork") from exc
    except InstallError as exc:
        raise LayoutLensIssue("download", "lensDownload") from exc


def _resolve_runtime(python, install):
    if _ready(python):
        return python
    if os.getenv("STUDIO_FLOORPLAN_PYTHON"):
        raise LayoutLensIssue("python", "lensPython")
    if _ready(sys.executable):
        return sys.executable
    if not install:
        raise LayoutLensIssue("runtime", "lensDependencies")
    try:
        install_runtime(python)
    except (InstallError, OSError, subprocess.SubprocessError) as exc:
        raise LayoutLensIssue("runtime", "lensRuntime") from exc
    return python


def require_model(data_dir, *, action="auto", upload=None):
    """Check without network I/O, or prepare the model for recognition and manual retries."""
    model, python = configuration(data_dir)
    install = action != "check" and auto_install()
    if not _INSTALL_LOCK.acquire(blocking=action == "auto"):
        raise LayoutLensIssue("busy", "lensBusy")
    try:
        _resolve_model(model, install=install, upload=upload)
        return model, _resolve_runtime(python, install)
    except OSError as exc:
        raise LayoutLensIssue("storage", "lensStorage") from exc
    finally:
        _INSTALL_LOCK.release()


def prepare(data_dir):
    """Best-effort entry point for the CLI and standalone segmentation callers."""
    try:
        return require_model(data_dir)
    except LayoutLensIssue as error:
        LOGGER.warning("LayoutLens setup failed: %s", error.message.code)
        return None


if __name__ == "__main__":
    from .config import Settings

    result = prepare(Settings().data_dir)
    if not result:
        sys.exit(
            "LayoutLens installation failed. Check network, model weights and Python environment. See docs/getting-started.md"
        )
    print("LayoutLens is ready", *result)
