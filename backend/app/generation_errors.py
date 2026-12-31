"""面向用户的生成表单校验提示，不返回校验库内部信息。"""

import json
from pathlib import Path

from .public_errors import (
    diagnostic_language,
    error_payload,
    error_text,
    public_diagnostic,
)

LABELS = json.loads(
    (Path(__file__).resolve().parents[2] / "shared/generation-fields.json").read_text(encoding="utf-8")
)


def generation_validation_payload(errors):
    language = diagnostic_language.get()
    messages = []
    issues = []
    for error in errors:
        field = next((p for p in error.get("loc", ()) if p in LABELS), None)
        label = LABELS[field][language] if field else error_text("parameters")
        kind = error.get("type", "")
        params = {"field": field} if field else {}
        if kind == "string_too_long":
            params["limit"] = int(error["ctx"]["max_length"])
        elif kind not in {"missing", "custom_style_required", "literal_error"}:
            kind = "invalid_format"
        message = error_text(kind).replace("{{field}}", label)
        if "limit" in params:
            message = message.replace("{{limit}}", str(params["limit"]))
        cause = public_diagnostic(error.get("ctx", {}).get("error"))
        if cause is not None:
            issue = error_payload(cause.code, cause=cause)
        else:
            issue = {"detail": message, "error_code": kind, "error_params": params}
        if issue["detail"] not in messages:
            messages.append(issue["detail"])
            issues.append(issue)
    if not issues:
        return error_payload("invalidRequest")
    payload = {"detail": ("；" if language == "zh" else " ").join(messages)}
    if len(issues) == 1:
        return issues[0]
    payload["issues"] = issues
    return payload
