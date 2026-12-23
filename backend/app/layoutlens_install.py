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

    def __init__(self, code, message):
        super().__init__(message)
        self.code = code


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
            LOGGER.info("LayoutLens 下载完成，正在校验")

    model.parent.mkdir(parents=True, exist_ok=True)
    integrity = "sha256-" + base64.b64encode(bytes.fromhex(SHA256)).decode()
    with TemporaryDirectory(dir=model.parent) as scratch:
        downloads = Downloads(
            scratch, hosts={"github.com", "release-assets.githubusercontent.com"}
        )
        async with asyncio.timeout(180):
            asset = await downloads.archive(URL, integrity, progress, limit=SIZE)
        if asset.stat().st_size != SIZE:
            raise InstallError("LayoutLens 文件大小异常")
        _replace_model(asset, model)


def _replace_model(asset, model):
    # The old default location may contain a user's own fine-tuned model.
    if model.is_file():
        backup = model.with_suffix(f".{uuid4().hex}.bak")
        shutil.copy2(model, backup)
        LOGGER.warning("原有权重已备份到 %s", backup)
    asset.replace(model)


def _import_model(upload, model):
    model.parent.mkdir(parents=True, exist_ok=True)
    with TemporaryDirectory(dir=model.parent) as scratch:
        asset = Path(scratch) / "LayoutLens.onnx"
        with asset.open("wb") as output:
            shutil.copyfileobj(upload, output, length=1024 * 1024)
        if not verified(asset):
            raise LayoutLensIssue(
                "invalid", f"文件校验失败，请从 GitHub 下载完整的 {VERSION} 版 LayoutLens.onnx。"
            )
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
        raise InstallError("未找到独立推理环境，跳过依赖安装")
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
        raise InstallError("LayoutLens 运行环境验证失败")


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
        if upload is not None or model.name.lower() == "structure.onnx" or not model.is_file():
            raise LayoutLensIssue(
                "custom", "请检查 STUDIO_FLOORPLAN_MODEL 指定的自定义模型路径，或清除配置后重启。"
            )
        return
    if upload is not None:
        _import_model(upload, model)
        return
    if verified(model):
        return
    if not install:
        if model.is_file():
            raise LayoutLensIssue("invalid", f"本机模型与 {VERSION} 校验值不一致，请更新模型。")
        raise LayoutLensIssue("missing", "本机缺少 LayoutLens 模型。")
    try:
        LOGGER.info("正在下载 LayoutLens %s", VERSION)
        asyncio.run(download_model(model))
    except (httpx.HTTPError, httpx.InvalidURL, TimeoutError, ImportError, ValueError) as exc:
        raise LayoutLensIssue(
            "network", "下载失败，可能是网络或代理连接异常，请检查后重试。"
        ) from exc
    except InstallError as exc:
        raise LayoutLensIssue(
            "download", "下载或校验失败，请检查网络、代理设置，或从 GitHub 手动下载。"
        ) from exc


def _resolve_runtime(python, install):
    if _ready(python):
        return python
    if os.getenv("STUDIO_FLOORPLAN_PYTHON"):
        raise LayoutLensIssue(
            "python", "指定的 Python 缺少运行依赖，请检查 STUDIO_FLOORPLAN_PYTHON 配置。"
        )
    if _ready(sys.executable):
        return sys.executable
    if not install:
        raise LayoutLensIssue("runtime", "模型已下载，还需安装本地推理依赖。")
    try:
        install_runtime(python)
    except (InstallError, OSError, subprocess.SubprocessError) as exc:
        raise LayoutLensIssue(
            "runtime", "推理依赖安装失败，请检查 Python 环境和访问 PyPI 的网络或代理设置。"
        ) from exc
    return python


def require_model(data_dir, *, action="auto", upload=None):
    """Check without network I/O, or prepare the model for recognition and manual retries."""
    model, python = configuration(data_dir)
    install = action != "check" and auto_install()
    if not _INSTALL_LOCK.acquire(blocking=action == "auto"):
        raise LayoutLensIssue("busy", "正在准备 LayoutLens，请稍候。")
    try:
        _resolve_model(model, install=install, upload=upload)
        return model, _resolve_runtime(python, install)
    except OSError as exc:
        raise LayoutLensIssue(
            "storage", "无法读写本地模型，请检查磁盘空间和数据目录权限。"
        ) from exc
    finally:
        _INSTALL_LOCK.release()


def prepare(data_dir):
    """Best-effort entry point for the CLI and standalone segmentation callers."""
    try:
        return require_model(data_dir)
    except LayoutLensIssue as error:
        LOGGER.warning("LayoutLens 准备失败：%s", error)
        return None


if __name__ == "__main__":
    from .config import Settings

    result = prepare(Settings().data_dir)
    if not result:
        sys.exit(
            "LayoutLens 安装失败，请检查网络、权重及 Python 环境，参见 docs/getting-started.md"
        )
    print("LayoutLens 已就绪", *result)
