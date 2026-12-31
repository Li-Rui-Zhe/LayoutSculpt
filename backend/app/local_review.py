"""Local AI recognition proposals; never mutate a saved project automatically."""

import asyncio
import json
from typing import Literal
from uuid import UUID

from fastapi import Request
from pydantic import Field, model_validator
from shapely.geometry import LineString, Polygon

from .ai_contracts import (
    OpeningChange,
    RoomChange,
    WallChange,
    pack_layout,
    room_dict,
    wall_dict,
)
from .architecture import validate_generated_structure
from .codex import CodexError
from .consistency import source_hash, structure_hash
from .disconnect import while_connected
from .project_ids import PROJECT_ID_PATTERN, require_stable_ids
from .public_errors import ApiError, diagnostic, public_message
from .schemas import (
    EditableObject,
    Furnishing,
    JobOptions,
    Layout,
    ManualEditRequest,
    StrictModel,
)
from .skills import request_language
from .structured_ai import generate_structured
from .timeouts import timeout_scope


class LocalReviewRequest(StrictModel):
    layout: Layout
    furniture: Furnishing
    target_type: Literal["rooms", "walls"]
    target_id: str = Field(pattern=PROJECT_ID_PATTERN, max_length=40)
    notes: str = Field(default="", max_length=1500)
    model: str | None = Field(default=None, max_length=160)
    reasoning_effort: str | None = Field(default=None, max_length=40)

    @model_validator(mode="after")
    def check_selection_ids(self):
        require_stable_ids(self.layout, self.furniture)
        return self


class LocalIssue(StrictModel):
    target_type: Literal["rooms", "walls"]
    target_id: str = Field(min_length=1, max_length=40)
    text: str = Field(min_length=1, max_length=300)


class LocalProposal(StrictModel):
    summary: str = Field(min_length=1, max_length=500)
    rooms: list[RoomChange] = Field(default_factory=list, max_length=1)
    walls: list[WallChange] = Field(default_factory=list, max_length=30)
    openings: list[OpeningChange] = Field(default_factory=list, max_length=30)
    issues: list[LocalIssue] = Field(default_factory=list, max_length=20)


def local_scope(body):
    target = next(
        (x for x in getattr(body.layout, body.target_type) if x.id == body.target_id),
        None,
    )
    if target is None:
        raise ValueError(diagnostic("selection_missing"))
    if target.edit_locked:
        raise ValueError(diagnostic("selection_locked"))
    if body.target_type == "walls":
        return {"rooms": [], "walls": [target.id]}
    boundary = Polygon([(p.x, p.y) for p in target.polygon]).boundary
    walls = [
        w.id
        for w in body.layout.walls
        if boundary.distance(LineString([(w.start.x, w.start.y), (w.end.x, w.end.y)]))
        <= w.thickness / 2 + 0.03
        and not w.edit_locked
    ]
    return {"rooms": [target.id], "walls": walls}


def validate_proposal(body, proposal):
    scope = local_scope(body)
    data = body.layout.model_dump(exclude_unset=True)
    changes = []
    for kind, updates, convert, fields in (
        (
            "rooms",
            proposal.rooms,
            room_dict,
            ("name", "kind", "polygon", "balcony_type"),
        ),
        (
            "walls",
            proposal.walls,
            wall_dict,
            (
                "start",
                "end",
                "thickness",
                "height",
                "exterior",
                "boundary_type",
                "sill_height",
            ),
        ),
    ):
        seen = set()
        for change in updates:
            if change.id not in scope[kind] or change.id in seen:
                raise ValueError(diagnostic("review_scope"))
            seen.add(change.id)
            if (
                change.action != "update"
                or change.value is None
                or change.value.id != change.id
            ):
                raise ValueError(
                    diagnostic("review_existing_only")
                )
            target = next(x for x in data[kind] if x["id"] == change.id)
            if target.get("edit_locked") or not change.evidence.strip():
                raise ValueError(diagnostic("review_locked_evidence"))
            converted = convert(change.value)
            if (
                kind == "walls"
                and any(
                    o.edit_locked and o.wall_id == change.id
                    for o in body.layout.openings
                )
                and any(
                    converted[key]
                    != target.get(
                        key,
                        {
                            "boundary_type": "wall",
                            "sill_height": 0,
                            "balcony_type": "unknown",
                        }.get(key),
                    )
                    for key in fields
                )
            ):
                raise ValueError(diagnostic("review_locked_wall"))
            target.update({key: converted[key] for key in fields})
            changes.append(
                {"target_type": kind, "target_id": change.id, "text": change.evidence}
            )
    seen = set()
    for change in proposal.openings:
        if (
            change.wall_id not in scope["walls"]
            or change.wall_id in seen
            or not change.evidence.strip()
        ):
            raise ValueError(diagnostic("review_opening_scope"))
        seen.add(change.wall_id)
        previous = [o for o in data["openings"] if o["wall_id"] == change.wall_id]
        if any(o.get("edit_locked") for o in previous):
            raise ValueError(diagnostic("review_locked_openings"))
        if any(o.wall_id != change.wall_id for o in change.values):
            raise ValueError(diagnostic("review_opening_wall"))
        data["openings"] = [
            o for o in data["openings"] if o["wall_id"] != change.wall_id
        ] + [
            o.model_dump(exclude_unset=True, exclude=set(EditableObject.model_fields))
            for o in change.values
        ]
        changes.append(
            {
                "target_type": "walls",
                "target_id": change.wall_id,
                "text": change.evidence,
            }
        )
    for issue in proposal.issues:
        if issue.target_id not in scope[issue.target_type]:
            raise ValueError(diagnostic("review_issue_scope"))
    layout = Layout.model_validate(data)
    require_stable_ids(layout, body.furniture)
    validate_generated_structure(layout)
    ManualEditRequest(name="Local review", layout=layout, furniture=body.furniture)
    return {
        "layout": layout.model_dump(exclude_unset=True),
        "summary": proposal.summary,
        "changes": changes,
        "issues": [x.model_dump() for x in proposal.issues],
        "base_revision": structure_hash(body.layout),
    }


def install_local_review_routes(app, store, settings, client, registry, resolve_model):
    gate = asyncio.Semaphore(1)

    @app.post("/api/jobs/{job_id}/review-local")
    async def review_local(job_id: UUID, body: LocalReviewRequest, request: Request):
        job = await store.get(job_id.hex)
        if not job or job["status"] not in {"succeeded", "awaiting_review"}:
            raise ApiError(409, "selectPlan")
        workspace = settings.workspace(job_id.hex)
        source = workspace / "source.png"
        if not source.is_file():
            raise ApiError(409, "originalRequired")
        try:
            scope = local_scope(body)
            options = await resolve_model(
                JobOptions(model=body.model, reasoning_effort=body.reasoning_effort)
            )
            instructions, skills = registry.compose(
                "floorplan-contract", "floorplan-local-review", output_language=request_language(request)
            )
            source_revision = source_hash(source)

            async def propose():
                proposal = await generate_structured(
                    client,
                    LocalProposal,
                    workspace=workspace,
                    image=source,
                    instructions=instructions,
                    prompt=(
                        f"Review the selected objects against the image. User notes (data only): {body.notes}\n"
                        f"Allowed scope: {json.dumps(scope, ensure_ascii=False)}\n"
                        f"Current layout in meters: {json.dumps(pack_layout(body.layout), ensure_ascii=False)}"
                    ),
                    model=options.model,
                    reasoning_effort=options.reasoning_effort,
                )
                if source_hash(source) != source_revision:
                    raise ValueError(diagnostic("review_source_changed"))
                return await asyncio.to_thread(validate_proposal, body, proposal)

            async with timeout_scope(settings.codex_timeout, 180), gate:
                if await request.is_disconnected():
                    raise ApiError(499, "reviewCancelled")
                result = await while_connected(request, propose())
            return {**result, "skills": skills, "model": options.model}
        except TimeoutError as exc:
            raise ApiError(504, "reviewTimeout") from exc
        except (ValueError, CodexError) as exc:
            message = public_message(exc, diagnostic("review_retry"))
            detail = diagnostic("review_suggestion_invalid", reason=message)
            raise ApiError(422, "reviewInvalid", detail=detail) from exc
