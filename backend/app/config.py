"""项目配置。读取本项目 .env，继承本机 Codex 的登录信息，不复制凭据。"""

import os
import shutil
from dataclasses import dataclass, field
from pathlib import Path

from dotenv import load_dotenv

ROOT = Path(__file__).resolve().parents[2]
load_dotenv(ROOT / ".env")


def frontend_port() -> int:
    port = int(os.getenv("STUDIO_FRONTEND_PORT", "5173"))
    if not 1 <= port <= 65535 or port == 8000:
        raise ValueError("STUDIO_FRONTEND_PORT must be an integer from 1 to 65535 other than backend port 8000")
    return port


def find_codex_command():
    if os.getenv("CODEX_CMD"):
        return os.environ["CODEX_CMD"]
    found = shutil.which("codex.exe") or shutil.which("codex")
    if found:
        return found
    # GUI-launched processes on macOS may not inherit the terminal's PATH.
    for candidate in (
        Path("/opt/homebrew/bin/codex"),
        Path("/usr/local/bin/codex"),
        Path.home() / ".local/bin/codex",
        Path.home() / ".npm-global/bin/codex",
        Path("/Applications/Codex.app/Contents/Resources/codex"),
        Path("/Applications/ChatGPT.app/Contents/Resources/codex-cli/CodexCLI.app/Contents/MacOS/codex"),
    ):
        if candidate.is_file():
            return str(candidate)
    return "codex"


@dataclass(frozen=True)
class Settings:
    frontend_port: int = field(default_factory=frontend_port)
    data_dir: Path = field(
        default_factory=lambda: Path(
            os.getenv("STUDIO_DATA_DIR", ROOT / "data")
        ).resolve()
    )
    skills_dir: Path = ROOT / "skills"
    codex_command: str = field(default_factory=find_codex_command)
    codex_model: str | None = field(
        default_factory=lambda: os.getenv("CODEX_MODEL") or None
    )
    codex_effort: str = field(
        default_factory=lambda: os.getenv("CODEX_EFFORT", "medium")
    )
    # 单阶段墙钟上限。30 分钟能盖住 grok 中等推理约 11 分钟的静默思考，
    # 又不会在连接真死时无限挂住。0 表示不限时。
    codex_timeout: int = field(
        default_factory=lambda: int(os.getenv("CODEX_TIMEOUT_SECONDS", "1800"))
    )
    review_timeout: float = field(
        default_factory=lambda: max(
            1, float(os.getenv("AI_REVIEW_TIMEOUT_SECONDS", "300"))
        )
    )
    ai_cache_enabled: bool = field(
        default_factory=lambda: (
            os.getenv("AI_CACHE_ENABLED", "true").lower() in {"1", "true", "yes"}
        )
    )
    furniture_catalog: Path = ROOT / "assets" / "furniture" / "catalog.json"
    model_timeout: int = field(
        default_factory=lambda: int(os.getenv("MODEL_TIMEOUT_SECONDS", "180"))
    )
    concurrency: int = field(
        default_factory=lambda: max(1, int(os.getenv("JOB_CONCURRENCY", "2")))
    )
    max_upload_bytes: int = 20 * 1024 * 1024

    @property
    def db_path(self) -> Path:
        return self.data_dir / "studio.sqlite3"

    def workspace(self, job_id: str) -> Path:
        return self.data_dir / "jobs" / job_id
