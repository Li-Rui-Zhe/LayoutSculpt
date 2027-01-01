"""Localized diagnostics and safe public responses for HTTP and background jobs."""

import json
import re
from contextvars import ContextVar
from pathlib import Path

from fastapi import HTTPException
from pydantic import ValidationError

ERRORS = json.loads(
    (Path(__file__).resolve().parents[2] / "shared/api-errors.json").read_text(encoding="utf-8")
)
diagnostic_language = ContextVar("diagnostic_language", default="zh")
_PLACEHOLDER = re.compile(r"{{(\w+)}}")
_PRIVATE = re.compile(
    r"https?://|[A-Za-z]:[\\/]|/(?:Users|home|tmp|var)/|sk-[\w-]+|Bearer\s|api[_-]?key|authorization|Traceback|input_value=|sub2api",
    re.IGNORECASE,
)


def error_text(code):
    return ERRORS.get(code, ERRORS["unknown"])[diagnostic_language.get()]


class Diagnostic(str):
    """Keep a machine-readable cause while supporting ordinary exception messages."""

    def __new__(cls, text, code, params):
        value = super().__new__(cls, text)
        value.code = code
        value.params = params
        return value

    def fields(self):
        return {
            "error_code": self.code,
            "error_params": {
                name: value.fields() if isinstance(value, Diagnostic) else value
                for name, value in self.params.items()
            },
        }

    def __getnewargs__(self):
        return str(self), self.code, self.params


def diagnostic(code, **params):
    template = ERRORS[code][diagnostic_language.get()]
    text = _PLACEHOLDER.sub(lambda match: str(params[match[1]]), template)
    return Diagnostic(text, code, params)


def public_diagnostic(error):
    """Only forward typed messages with safe, bounded interpolation values."""
    if isinstance(error, BaseException) and len(error.args) == 1:
        error = error.args[0]
    if not isinstance(error, Diagnostic) or len(error) > 600 or _PRIVATE.search(error):
        return None
    if any(
        not isinstance(value, (str, int, float))
        or _PRIVATE.search(str(value))
        or (isinstance(value, Diagnostic) and public_diagnostic(value) is None)
        for value in error.params.values()
    ):
        return None
    return error


def message_entry(text):
    """Capture a trusted diagnostic before JSON or model validation strips its type."""
    cause = public_diagnostic(text)
    return {"message": str(text), **(cause.fields() if cause else {})}


def message_identity(message):
    """Compare structured notifications without their rendered translation."""
    entry = message.fields() if isinstance(message, Diagnostic) else message
    if isinstance(entry, dict) and (entry.get("code") or entry.get("error_code")):
        entry = {key: value for key, value in entry.items() if key != "message"}
    return json.dumps(entry, sort_keys=True, ensure_ascii=False)


def unique_messages(messages):
    """Preserve order and keep authored text distinct from identical system messages."""
    unique = {}
    for message in messages:
        unique.setdefault(message_identity(message), message)
    return list(unique.values())


def message_list(key, entries):
    """Plain strings are a projection for existing readers and exported documents."""
    return {key: [entry["message"] for entry in entries], key + "_entries": entries}


def diagnostic_list(key, messages):
    return message_list(key, [message_entry(text) for text in messages])


def error_payload(code: str, *, cause=None):
    if cause is None:
        return {"detail": error_text(code), "error_code": code}
    return {"detail": str(cause), **cause.fields()}


class ApiError(HTTPException):
    def __init__(self, status_code: int, code: str, *, detail=None):
        self.code = code
        self.diagnostic = public_diagnostic(detail)
        message = error_text(code)
        if detail:
            message = public_message(detail, message)
        self.has_detail = message != error_text(code)
        super().__init__(status_code, detail=message)


class PublicInputError(ValueError):
    def __init__(self, code: str):
        self.code = code
        super().__init__(error_text(code))


def public_message(error, fallback=None):
    if isinstance(error, ValidationError):
        return error_text("invalidSettings")
    cause = public_diagnostic(error)
    if cause is not None:
        return cause
    # Stored public messages and explicit API labels are strings. Never publish
    # a raw exception based on the language of its text.
    if not isinstance(error, str) or not error or len(error) > 600 or _PRIVATE.search(error):
        return fallback if fallback is not None else error_text("unknown")
    return error
