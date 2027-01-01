"""AI 失败分类。诊断只保存白名单字段，不暴露上游响应、地址或凭据。"""

import re

from pydantic import ValidationError

from .public_errors import ERRORS, diagnostic, error_text
from .structured_ai import InvalidAIResult

PROVIDER_ERRORS = {
    "unauthorized": "authentication",
    "usageLimitExceeded": "quota_exceeded",
    "sessionBudgetExceeded": "quota_exceeded",
    "rateLimitExceeded": "rate_limited",
    "contextWindowExceeded": "context_exceeded",
    "serverOverloaded": "service_unavailable",
    "internalServerError": "service_unavailable",
}
HTTP_ERRORS = {
    401: "authentication",
    402: "quota_exceeded",
    403: "authentication",
    429: "rate_limited",
    **dict.fromkeys((500, 502, 503, 504), "service_unavailable"),
}
CONNECTION_ERRORS = {
    "httpConnectionFailed",
    "responseStreamConnectionFailed",
    "responseStreamDisconnected",
    "responseTooManyFailedAttempts",
}


# Room numbers, dimensions and counts can coincide with HTTP status codes.
_HTTP_STATUS = re.compile(
    r"(?:\b(?:http(?:/\d+(?:\.\d+)?)?|status(?:[ _-]?code)?)\b[\s:=]+|^\s*(?=\d{3}\s*$))"
    r"(400|401|402|403|429|500|502|503|504)\b"
)


def _message_code(message, kind, status):
    if "schema" in message and ("invalid" in message or status == 400):
        return "invalid_contract"
    if "not supported" in message or "unsupported" in message:
        return "model_unavailable"
    if kind == "badRequest" or status == 400:
        return "invalid_request"
    if any(
        s in message
        for s in (
            "unauthorized",
            "authentication",
            "permission denied",
            "api key",
        )
    ):
        return "authentication"
    if any(s in message for s in ("insufficient_quota", "quota exceeded", "usage limit")):
        return "quota_exceeded"
    if "rate limit" in message or "rate_limit" in message:
        return "rate_limited"
    if any(s in message for s in ("empty response", "0 tokens")):
        return "empty_response"
    if any(
        s in message
        for s in (
            "connection reset",
            "connection closed",
            "connection aborted",
            "stream disconnected",
            "temporarily unavailable",
            "internal server error",
            "server overloaded",
        )
    ):
        return "connection_lost"
    return "unknown"


def classify_ai_error(error):
    if isinstance(error, (InvalidAIResult, ValidationError)):
        return {"code": "invalid_result", "retryable": False}
    raw = getattr(error, "detail", error)
    info = raw.get("codexErrorInfo") if isinstance(raw, dict) else None
    status = getattr(error, "http_status", None)
    kind = info if isinstance(info, str) else None
    if isinstance(info, dict) and info:
        kind, detail = next(iter(info.items()))
        if isinstance(detail, dict):
            status = status or detail.get("httpStatusCode")
    if not isinstance(status, int) or not 100 <= status <= 599:
        status = None
    message = str(raw).casefold()
    explicit = getattr(error, "code", None)
    if (
        status is None
        and not explicit
        and not kind
        and not isinstance(error, (ValueError, OSError))
    ):
        match = _HTTP_STATUS.search(message)
        status = int(match.group(1)) if match else None
    # 结构化错误优先。只有供应商缺失类型信息时，才解释其自由文本。
    code = (
        explicit
        if isinstance(explicit, str)
        and (explicit in FAILURE_CODES or explicit in {"busy", "incompatible"})
        else None
    )
    if not code:
        code = PROVIDER_ERRORS.get(kind) or HTTP_ERRORS.get(status)
    if not code:
        if isinstance(error, TimeoutError):
            code = "timeout"
        elif isinstance(error, ConnectionError) or kind in CONNECTION_ERRORS:
            code = "connection_lost"
        elif isinstance(error, ValueError):
            code = "unknown"
        else:
            code = _message_code(message, kind, status)
    result = {
        "code": code,
        "retryable": code
        in {
            "empty_response",
            "rate_limited",
            "service_unavailable",
            "connection_lost",
            "timeout",
        },
    }
    if status is not None:
        result["http_status"] = status
    return result


def require_account_access(exc):
    """Do not checkpoint an account failure as a completed optional review."""
    # Geometry validation messages can contain coordinates such as 401 or 402.
    if isinstance(exc, ValueError):
        return
    if classify_ai_error(exc)["code"] in {"quota_exceeded", "authentication"}:
        raise exc


FAILURE_CODES = {key.removeprefix("ai_") for key in ERRORS if key.startswith("ai_")}


def ai_failure_message(error, stage):
    code = classify_ai_error(error)["code"]
    if code not in FAILURE_CODES:
        return None
    return diagnostic(
        "inferenceTimeout" if code == "timeout" else "inferenceFailed",
        stage=stage,
        reason=error_text("ai_" + code),
    )
