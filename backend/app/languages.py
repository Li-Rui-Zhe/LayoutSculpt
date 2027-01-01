"""Language codes shared with the workbench and the generated API contract."""

import json
from pathlib import Path
from typing import Literal

_config = json.loads(
    (Path(__file__).resolve().parents[2] / "shared/languages.json").read_text(
        encoding="utf-8"
    )
)
LANGUAGES = _config["languages"]
DEFAULT_LANGUAGE = _config["defaultLanguage"]
Language = Literal[tuple(LANGUAGES)]
