"""Localize system defaults without interpreting user-provided names."""

import json
from pathlib import Path

from .public_errors import diagnostic_language

_LABELS = json.loads(
    (Path(__file__).resolve().parents[2] / "shared/project-labels.json").read_text(encoding="utf-8")
)


def project_label(key, language=None):
    return _LABELS[key][language or diagnostic_language.get()]
