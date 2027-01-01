"""Keep the message, translation parameters and origin together across revisions."""

from ..public_errors import (
    diagnostic,
    message_entry,
    message_identity,
    message_list,
    unique_messages,
)


def document_messages(texts, saved):
    """The layout editor and AI exchange plain strings. Only carry over unchanged notes."""
    if texts == [entry["message"] for entry in saved]:
        return saved
    by_text = {}
    for entry in saved:
        text = entry["message"]
        # When identical text has multiple origins, an edit cannot identify the author.
        by_text[text] = entry if text not in by_text else None
    return [by_text.pop(text, None) or message_entry(text) for text in texts]


def inherited_messages(result, source, texts):
    saved = [entry for entry in result.get("warnings_entries", []) if entry.get("source") == source]
    return document_messages(texts, [
        {key: value for key, value in entry.items() if key != "source"} for entry in saved
    ])


def _restore_diagnostic(entry):
    params = {
        key: _restore_diagnostic(value) if isinstance(value, dict) else value
        for key, value in entry.get("error_params", {}).items()
    }
    return diagnostic(entry["error_code"], **params)


def resumed_notes(state):
    """Render existing diagnostics in the current planning language for the AI."""
    entries = state.get("furnishing_messages")
    if entries is None:
        return state["furniture"]["notes"]
    notes = []
    for entry in entries:
        try:
            notes.append(_restore_diagnostic(entry) if "error_code" in entry else entry["message"])
        except (KeyError, TypeError):
            notes.append(entry["message"])
    return notes


def review_message(review):
    return {
        "message": review.get("message") or review["summary"],
        **{key: review[key] for key in ("code", "params") if key in review},
    }


def job_warnings(state, checks, *, delivery=None):
    layout = state.get("layout_messages")
    if layout is None:
        layout = [message_entry(text) for text in state["layout"].get("warnings", [])]
    entries = [dict(entry, source="layout") for entry in layout]
    if delivery is not None:
        if delivery["delivery_notice"] and not state["furniture"]["items"]:
            entries.append({
                "message": delivery["delivery_notice"],
                "code": "events." + delivery["delivery_notice_code"],
                "params": {},
                "source": "delivery",
            })
        furniture = state.get("furnishing_messages")
        if furniture is None:
            furniture = [message_entry(text) for text in state["furniture"].get("notes", [])]
        entries.extend(dict(entry, source="furniture") for entry in furniture)
    entries.extend(message_entry(text) for text in checks)
    review = state.get("ai_review") or {}
    entries.extend(review.get("notes_entries", []))
    if review.get("message") and (delivery is None or review.get("status") in {"incomplete", "timed_out"}):
        event = review_message(review)
        if message_identity(event) not in {message_identity(entry) for entry in layout}:
            entries.append(event)
    return message_list("warnings", unique_messages(entries))
