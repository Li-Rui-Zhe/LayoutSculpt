"""Shared labels for generated designs, reports, drawings and furniture lists."""

import json
from pathlib import Path

from .languages import LANGUAGES
from .languages import Language as ReportLanguage
from .white_furniture import FURNITURE_USES, WHITE_FURNITURE

_shared = Path(__file__).resolve().parents[2] / "shared"
_pairs = json.loads((_shared / "report.json").read_text(encoding="utf-8"))
REPORT_LABELS = {
    lang: {key: pair[lang] for key, pair in _pairs.items()}
    for lang in LANGUAGES
}
ENGLISH_MATERIALS = json.loads((_shared / "materials.en.json").read_text(encoding="utf-8"))
_kinds = json.loads((_shared / "furniture-kinds.json").read_text(encoding="utf-8"))
_english_assets = json.loads((_shared / "furniture.en.json").read_text(encoding="utf-8"))
_catalog = _shared.parent / "assets/furniture/catalog.json"
try:
    _builtin_names = {
        entry["kind"]: entry["name"]
        for entry in json.loads(_catalog.read_text(encoding="utf-8"))["items"]
    }
except (OSError, ValueError, KeyError):
    _builtin_names = {}


def builtin_name(key, lang: ReportLanguage):
    if lang == "en" and key in _english_assets:
        return _english_assets[key]["name"]
    return _builtin_names.get(key)


def template_name(key, lang: ReportLanguage):
    return WHITE_FURNITURE[key]["label"][lang]


def furniture_name(item, lang: ReportLanguage):
    if not item.get("auto_name") and item.get("name"):
        return item["name"]
    asset = item.get("panorama_asset") or {}
    key = asset.get("catalog_kind")
    if item.get("asset_id") and asset.get("snapshot") == item["asset_id"]:
        name = builtin_name(key, lang)
        if name:
            return name
    use = item.get("use_id")
    if use in FURNITURE_USES:
        return FURNITURE_USES[use][lang]
    template = item.get("white_template")
    if template in WHITE_FURNITURE and WHITE_FURNITURE[template]["kind"] == item["kind"]:
        return template_name(template, lang)
    return _kinds.get(item["kind"], {}).get(lang) or item.get("name") or item["kind"]
