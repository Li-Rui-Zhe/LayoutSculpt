"""只用可验证的本地来源记录补历史样板标记，不生成“人工已确认”。"""
import hashlib
import json
import re


def source_kind(settings, job):
    recorded = (job.get("result") or {}).get("consistency", {}).get("source_kind")
    if recorded:
        return recorded
    current = job["id"]
    visited = set()
    source = settings.workspace(current) / "source.png"
    for _ in range(30):
        if not isinstance(current, str) or not re.fullmatch(r"[a-f0-9]{32}", current) or current in visited:
            break
        visited.add(current)
        folder = settings.workspace(current)
        try:
            path = folder / "manifest.json"
            manifest = json.loads(path.read_text(encoding="utf-8")) if path.is_file() else {}
            if manifest.get("source") == "authored_sample":
                root = folder / "source.png"
                if source.is_file() and root.is_file() and hashlib.sha256(source.read_bytes()).digest() == hashlib.sha256(root.read_bytes()).digest():
                    return "authored_sample"
                break
            seed = json.loads((folder / "rebuild-seed.json").read_text(encoding="utf-8"))
            # 重新识别原图不沿用样板身份；仅沿确切的人工修改/重建链追溯。
            if seed.get("reidentify_of") or seed.get("restructure_of"):
                break
            current = seed.get("edited_of") or seed.get("rebuild_of") or ""
        except (OSError, ValueError, TypeError, AttributeError):
            break
    return "uploaded_plan"


PARENT_FIELDS = (
    "edited_of",
    "refine_of",
    "restructure_of",
    "reidentify_of",
    "recovered_structure_of",
    "rebuild_of",
)


def read_origin(folder):
    """无关联的原始任务返回空字典，损坏的关联记录返回 None。"""
    path = folder / "rebuild-seed.json"
    try:
        seed = json.loads(path.read_text(encoding="utf-8"))
    except FileNotFoundError:
        return {}
    except (OSError, ValueError):
        return None
    if not isinstance(seed, dict):
        return None
    if any(
        seed.get(key) is not None and not isinstance(seed[key], str)
        for key in PARENT_FIELDS
    ):
        return None
    return seed


def parent_id(origin):
    return next((origin[key] for key in PARENT_FIELDS if origin.get(key)), None)
