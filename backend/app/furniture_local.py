"""Bounded single-furniture AI proposals. No automatic project writes."""

import asyncio
import json
from pathlib import Path
from tempfile import TemporaryDirectory
from uuid import UUID

from fastapi import Request
from pydantic import Field

from .ai_requests import asset_input, furniture_input, layout_input
from .asset_selection import select_candidates
from .codex import CodexError
from .disconnect import while_connected
from .project_ids import PROJECT_ID_PATTERN
from .public_errors import ApiError, diagnostic, diagnostic_list
from .schemas import (
    FurnitureHeight,
    FurnitureSpan,
    JobOptions,
    ManualEditRequest,
    StrictModel,
)
from .skills import request_language
from .spatial.constraints import furnishing_issues
from .spatial.rules import RULES
from .structured_ai import generate_structured
from .timeouts import timeout_scope


class FurnitureLocalRequest(ManualEditRequest):
    target_id: str = Field(pattern=PROJECT_ID_PATTERN, max_length=100)
    notes: str = Field(min_length=1, max_length=1500)
    model: str | None = Field(default=None, max_length=160)
    reasoning_effort: str | None = Field(default=None, max_length=40)


class FurnitureProposal(StrictModel):
    summary: str = Field(min_length=1, max_length=500)
    asset_id: str | None = Field(default=None, max_length=100)
    x: float
    y: float
    elevation: float = Field(ge=0, le=RULES["maxElevation"])
    rotation: float = Field(ge=-360, le=360)
    width: FurnitureSpan
    depth: FurnitureSpan
    height: FurnitureHeight


def apply_furniture_proposal(body, proposal, template=None):
    data = body.furniture.model_dump()
    target = next(
        (f for f in data["items"] if f.get("edit_id") == body.target_id), None
    )
    if not target or target.get("edit_locked"):
        raise ValueError(diagnostic("selectUnlocked"))
    if any(
        f.parent_furniture_id == body.target_id for f in body.furniture.items
    ) or any(
        l.parent_furniture_id == body.target_id for l in body.layout.presentation_layers
    ):
        raise ValueError(diagnostic("detachFirst"))
    if template:
        if target.get("auto_name"):
            target.update(name=template["name"], auto_name=template["auto_name"])
        for key in ("kind", "asset_id", "source_asset_id", "asset_family", "diy",
                    "white_template", "use_id", "panorama_asset", "placement_surface"):
            target[key] = template.get(key)
    for key in ("x", "y", "elevation", "rotation", "width", "depth", "height"):
        target[key] = getattr(proposal, key)
    # 全屋结构与所有其他家具原样保留；只验证并返回所选对象。
    validated = ManualEditRequest(name=body.name, layout=body.layout, furniture=data)
    original_issues = set(furnishing_issues(body.furniture, body.layout))
    warnings = [
        text
        for text in furnishing_issues(validated.furniture, validated.layout)
        if text not in original_issues
    ]
    return {
        "item": next(
            f.model_dump()
            for f in validated.furniture.items
            if f.edit_id == body.target_id
        ),
        "summary": proposal.summary,
        **diagnostic_list("warnings", warnings[:8]),
    }


def install_furniture_local(
    app, store, settings, client, registry, resolve_model, library
):
    gate = asyncio.Semaphore(1)

    @app.post("/api/jobs/{job_id}/furniture-proposal")
    async def propose(job_id: UUID, body: FurnitureLocalRequest, request: Request):
        job = await store.get(job_id.hex)
        if not job or job["status"] != "succeeded":
            raise ApiError(409, "finishPlan")
        selected = next(
            (item for item in body.furniture.items if item.edit_id == body.target_id),
            None,
        )
        if not selected or selected.edit_locked:
            raise ApiError(422, "selectUnlocked")
        if not body.notes.strip():
            raise ApiError(422, "describeEdit")
        if any(
            item.parent_furniture_id == body.target_id
            for item in [*body.furniture.items, *body.layout.presentation_layers]
        ):
            raise ApiError(422, "detachFirst")
        try:
            options = await resolve_model(
                JobOptions(model=body.model, reasoning_effort=body.reasoning_effort),
                require_image=False,
            )
            catalog = select_candidates(
                item
                for item in await library.catalog(for_ai=True)
                if item.get("kind") == selected.kind
            )
            allowed = {item["asset_id"] for item in catalog}
            instructions, skills = registry.compose("furniture-local-edit", output_language=request_language(request))
            async with timeout_scope(settings.codex_timeout, 180), gate:
                with TemporaryDirectory(
                    prefix="furniture-proposal-", dir=settings.data_dir
                ) as directory:

                    async def generate():
                        others = [
                            furniture_input(
                                item, include={
                                    "name",
                                    "kind",
                                    "x",
                                    "y",
                                    "width",
                                    "depth",
                                    "height",
                                    "rotation",
                                    "elevation",
                                }
                            )
                            for item in body.furniture.items
                            if item.edit_id != body.target_id
                        ]
                        value = await generate_structured(
                            client,
                            FurnitureProposal,
                            workspace=Path(directory),
                            instructions=instructions,
                            model=options.model,
                            reasoning_effort=options.reasoning_effort,
                            prompt=(
                                f"User requirements: {body.notes}\nSelected item: {json.dumps(furniture_input(selected), ensure_ascii=False)}\n"
                                f"Layout: {json.dumps(layout_input(body.layout), ensure_ascii=False)}\n"
                                f"Room uses: {json.dumps(body.layout.room_uses)}\n"
                                f"Other furniture: {json.dumps(others, ensure_ascii=False)}\n"
                                f"Same-kind catalog: {json.dumps(asset_input(catalog), ensure_ascii=False)}"
                            ),
                        )
                        template = None
                        if value.asset_id and value.asset_id != selected.asset_id:
                            if value.asset_id not in allowed:
                                raise ValueError(diagnostic("editWrongAsset"))
                            template = await library.placement(value.asset_id)
                        return apply_furniture_proposal(body, value, template)

                    result = await while_connected(request, generate())
                    return {**result, "skills": skills}
        except TimeoutError as exc:
            raise ApiError(504, "editTimeout") from exc
        except (ValueError, CodexError) as exc:
            raise ApiError(422, "editInvalid", detail=exc) from exc
