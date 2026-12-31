"""Keep the version link independent of the workflow stage that resumes it."""

import json
import re
from typing import Literal, get_args

Operation = Literal["edit", "refine", "restructure", "reidentify", "recover", "rebuild", "import"]


def validate_origin(seed):
    if not isinstance(seed, dict):
        raise TypeError("Invalid project seed")
    operation = seed.get("operation")
    parent = seed.get("parent_id")
    if operation is None or operation == "import":
        if parent is not None:
            raise ValueError("Unexpected project parent")
    elif (
        operation not in get_args(Operation)
        or not isinstance(parent, str)
        or not re.fullmatch("[0-9a-f]{32}", parent)
    ):
        raise ValueError("Invalid project version")


def read_origin(folder):
    path = folder / "rebuild-seed.json"
    try:
        seed = json.loads(path.read_text(encoding="utf-8"))
        validate_origin(seed)
    except FileNotFoundError:
        return {}
    except (OSError, TypeError, ValueError):
        return None
    return {"parent_id": seed.get("parent_id"), "operation": seed.get("operation")}
