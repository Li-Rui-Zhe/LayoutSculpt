"""Material definitions shared with the React material library."""

import json
from pathlib import Path
from typing import Annotated

from pydantic import Field

ROOT = Path(__file__).resolve().parents[3]
CATALOG = json.loads(
    (ROOT / "assets/materials/catalog.json").read_text(encoding="utf-8")
)
FLOOR_MATERIALS = tuple(
    dict.fromkeys(
        CATALOG["categories"]["floor"]
        + CATALOG.get("legacy_categories", {}).get("floor", [])
    )
)
WALL_MATERIALS = tuple(CATALOG["categories"]["walls"])
MATERIALS = {item["id"]: item for item in CATALOG["items"]}
TEXTURE_PATTERN = r"^texture:[a-f0-9]{64}$"
TextureReference = Annotated[
    str, Field(pattern=TEXTURE_PATTERN, min_length=72, max_length=72)
]
CUSTOM_COLOR_PATTERN = r"^color:#[0-9a-fA-F]{6}$"
