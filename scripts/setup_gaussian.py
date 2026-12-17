"""Download the CPU single-photo models into the local studio data directory."""

import hashlib
import os
import shutil
from pathlib import Path
from tempfile import TemporaryDirectory
from urllib.request import urlopen

from dotenv import load_dotenv

PROJECT = Path(__file__).resolve().parents[1]
TRIPOSR = "https://huggingface.co/Heliosoph/triposr-onnx/resolve/0dcd0930a76734c7d21cea67ad04121f58effb83/"
FILES = {
    "triplane.onnx_data": (
        TRIPOSR + "triplane.onnx_data?download=true",
        "3c9725a9279127ea7828a4aa025eb58fac9c841cd77f9d5241367613b3286cae",
    ),
    "triplane.onnx": (
        TRIPOSR + "triplane.onnx",
        "70740d13d9c240df1f97e55c08d588fe3c930c5adbab64c2bea3d023fb07494f",
    ),
    "nerf.onnx": (
        TRIPOSR + "nerf.onnx",
        "3800e60cff68c45d6a299154d5daa50831ca3204ee245407da500fc2a01fbe7b",
    ),
    "birefnet-lite.onnx": (
        "https://github.com/danielgatis/rembg/releases/download/v0.0.0/BiRefNet-general-bb_swin_v1_tiny-epoch_232.onnx",
        "5600024376f572a557870a5eb0afb1e5961636bef4e1e22132025467d0f03333",
    ),
}


def digest(path):
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def main():
    load_dotenv(PROJECT / ".env")
    root = Path(os.getenv("STUDIO_DATA_DIR", PROJECT / "data")) / "furniture-model"
    root.mkdir(parents=True, exist_ok=True)
    for name, (url, expected) in FILES.items():
        target = root / name
        if target.is_file() and digest(target) == expected:
            print(f"校验通过 {name}")
            continue
        print(f"正在下载 {name}", flush=True)
        with TemporaryDirectory(dir=root) as directory:
            temp = Path(directory) / name
            with urlopen(url, timeout=120) as response, temp.open("wb") as out:
                shutil.copyfileobj(response, out, length=1024 * 1024)
            if digest(temp) != expected:
                raise SystemExit(f"{name} 校验失败，请重新运行安装脚本。")
            temp.replace(target)


if __name__ == "__main__":
    main()
