from __future__ import annotations

"""只拼接项目内选中的 Skill；为每个任务记录内容摘要，便于复现。"""
import hashlib
from pathlib import Path

from fastapi import Request

from .languages import DEFAULT_LANGUAGE, LANGUAGES
from .languages import Language as OutputLanguage


def request_language(request: Request, default: OutputLanguage = DEFAULT_LANGUAGE) -> OutputLanguage:
    """The UI sends its current language independently of the browser locale."""
    tag = request.headers.get("accept-language", "").split(",")[0].split(";")[0]
    language = tag.strip().lower().split("-")[0]
    return language if language in LANGUAGES else default


def language_instruction(language: OutputLanguage) -> str:
    target = LANGUAGES[language]["promptName"]
    return (
        f"output_language={language}. Write all generated user-facing text, including "
        f"furniture names, notes, warnings and explanations, in {target}. "
        "Keep user-defined names, quoted source labels, IDs, enum values and schema keys intact."
    )


class SkillRegistry:
    def __init__(self, root: Path):
        self.root = root

    def list(self):
        return [
            {
                "id": p.parent.name,
                "name": p.parent.name,
                "sha256": hashlib.sha256(p.read_bytes()).hexdigest()[:16],
            }
            for p in sorted(self.root.glob("*/SKILL.md"))
        ]

    def compose(self, *names: str, output_language: OutputLanguage = "zh") -> tuple[str, list[dict]]:
        allowed = {item["id"]: item for item in self.list()}
        parts = []
        manifest = []
        for name in dict.fromkeys(names):
            if name not in allowed:
                raise ValueError(f"Unknown project skill: {name}")
            text = (self.root / name / "SKILL.md").read_text(encoding="utf-8")
            parts.append(f'<project-skill name="{name}">\n{text}\n</project-skill>')
            manifest.append(allowed[name])
        parts.append(language_instruction(output_language))
        return "\n\n".join(parts), manifest
