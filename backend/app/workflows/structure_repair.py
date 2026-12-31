"""用局部图像和几何证据校验结构与墙段修复。"""

import asyncio

from shapely.geometry import LineString

from ..ai_contracts import (
    LayoutReviewPatch,
    apply_review_patch,
)
from ..ai_failures import require_account_access
from ..ai_requests import layout_input
from ..codex import CodexError
from ..consistency import structure_hash
from ..local_structure_repair import (
    apply_local_structure,
    same_place,
    validate_access,
)
from ..opening_review import (
    opening_review_bounds,
)
from ..outline_recesses import (
    layout_recess_findings,
)
from ..public_errors import diagnostic
from ..review_diagnostics import StructureError
from ..source_evidence import (
    DetailRegion,
    compare_source,
    detail_views,
    image_wall_findings,
)
from ..timeouts import timeout_scope
from ..wall_evidence import apply_wall_detail, combine_wall_observations


def keeps_original(patch):
    return not (
        patch.walls
        or patch.openings
        or patch.rooms
        or patch.outline
        or patch.scale_note
    )


def create_repair_steps(settings, store, run_agent):
    async def repair_structure_regions(
        state,
        candidate,
        targets,
        before_checks,
        evidence,
        audit,
        alignment,
        source,
        mask,
    ):
        # A local patch cannot settle a separate room or wall alignment issue.
        # Both providers can use the same crops during final review.
        combine = (
            all(
                t["code"] in {"opening_mismatch", "weak_image_wall", "outline_mismatch"} for t in targets
            )
            and any(
                f["blocking"] and f["code"] in {"room_position", "wall_position"}
                for checks in before_checks[:2]
                for f in checks
            )
        )
        pad = max(18, 0.6 / alignment["meters_per_pixel"])
        regions = []
        for finding in targets:
            x0, y0, x1, y1 = (
                opening_review_bounds(finding, alignment) if combine else finding["box"]
            )
            regions.append(
                DetailRegion(
                    box=[
                        max(0, x0 - pad),
                        max(0, y0 - pad),
                        min(alignment["image_width"], x1 + pad),
                        min(alignment["image_height"], y1 + pad),
                    ],
                    reason=finding["message"],
                )
            )
        workspace = settings.workspace(state["job_id"])
        images, views = await asyncio.to_thread(
            detail_views,
            source,
            workspace,
            evidence.model_copy(update={"regions": regions}),
            prefix="structure-detail",
        )
        if not images:
            return None
        if combine:
            alignment["local_repair"] = {
                "status": "combined",
                "revision": structure_hash(candidate),
                "targets": targets,
                "views": views,
            }
            return None
        await store.update(
            state["job_id"],
            stage_code="repair_structure",
            progress=32,
            agent_code="localAgent",
            message_code="local",
        )

        validated = None

        def validate_detail(patch):
            nonlocal validated
            if keeps_original(patch):
                if not patch.warnings and any(t["code"] == "outline_mismatch" for t in targets):
                    raise StructureError("outline_unresolved", diagnostic("outlineUnresolved"))
                validated = apply_review_patch(candidate, patch).model_dump()
                return
            layout = apply_local_structure(
                candidate, patch, views, alignment
            ).model_dump()
            after_checks = [
                compare_source(layout, evidence, alignment, source=source)["findings"],
                compare_source(layout, audit, alignment, source=source)["findings"],
                image_wall_findings(source, layout, alignment, mask=mask),
                layout_recess_findings(layout, alignment),
            ]
            improved = False
            for before, after in zip(before_checks, after_checks, strict=True):
                old = [f for f in before if f["blocking"]]
                new = [f for f in after if f["blocking"]]
                if any(
                    not any(same_place(f, previous) for previous in old) for f in new
                ):
                    raise StructureError("new_conflict", diagnostic("new_conflict"))
                improved |= any(
                    any(same_place(f, target) for target in targets)
                    and not any(same_place(f, current) for current in new)
                    for f in old
                )
            if not improved:
                raise StructureError("no_improvement", diagnostic("noRepairImprovement"))
            validated = layout

        alignment["local_repair"] = {
            "status": "needs_review",
            "attempted": True,
            "targets": targets,
            "revision": structure_hash(candidate),
        }
        try:
            async with timeout_scope(settings.review_timeout, settings.codex_timeout):
                _, trace = await run_agent(
                    {**state, "layout": candidate.model_dump()},
                    "structure_detail",
                    "floorplan-review",
                    LayoutReviewPatch,
                    {
                        "task": (
                            "Review the listed local issues against the source and matching crops. "
                            "Verify walls and openings before making minimal patches. Shorten walls "
                            "incorrectly extended across open passages. Preserve solid walls indicated "
                            "by thick exterior lines. Doors and windows require visible openings. "
                            "For projections, verify the outline, walls, rooms and access together. "
                            "Only fix confirmed issues, leaving uncertain geometry for review. "
                            "Use the layout's original meter coordinates for patches."
                        ),
                        **(
                            {
                                "recess_rule": (
                                    "path_px traces three consecutive exterior walls of a recess open "
                                    "to the outdoors. Update the outline, walls and adjacent rooms together. "
                                    "Use origin_px and meters_per_pixel to convert patch coordinates."
                                )
                            }
                            if any(
                                f["code"] == "outline_recess_mismatch" for f in targets
                            )
                            else {}
                        ),
                        "layout": layout_input(candidate),
                        "base_revision": structure_hash(candidate),
                        "local_findings": targets,
                        "image_views": views,
                        "origin_px": alignment["origin_px"],
                        "meters_per_pixel": alignment["meters_per_pixel"],
                    },
                    validate_detail,
                    artifact="structure-detail-patch",
                    reference_images=images,
                )
            return validated, trace
        except (ValueError, TimeoutError, CodexError, ConnectionError) as exc:
            require_account_access(exc)
            return None

    async def repair_wall_spans(
        state, candidate, findings, evidence, audit, alignment, source
    ):
        # Include both junctions and the adjacent space so a cabinet or doorway can be distinguished.
        pad = max(18, 0.6 / alignment["meters_per_pixel"])
        regions = []
        for f in findings:
            x0, y0, x1, y1 = f["box"]
            regions.append(
                DetailRegion(
                    box=[
                        max(0, x0 - pad),
                        max(0, y0 - pad),
                        min(alignment["image_width"], x1 + pad),
                        min(alignment["image_height"], y1 + pad),
                    ],
                    reason=f["message"],
                )
            )
        workspace = settings.workspace(state["job_id"])
        images, views = await asyncio.to_thread(
            detail_views,
            source,
            workspace,
            evidence.model_copy(update={"regions": regions}),
            prefix="wall-detail",
        )
        if not images:
            return None
        await store.update(
            state["job_id"],
            stage_code="check_walls",
            progress=32,
            agent_code="wallAgent",
            message_code="checkWalls",
        )

        observations = [evidence, audit] if audit else [evidence]

        def compare(layout):
            return [
                *(
                    compare_source(layout, observed, alignment, source=source)[
                        "findings"
                    ]
                    for observed in observations
                ),
                layout_recess_findings(layout, alignment),
            ]

        baseline = await asyncio.to_thread(compare, candidate.model_dump())
        validated = None

        def validate_detail(patch):
            nonlocal validated
            if keeps_original(patch):
                validated = apply_review_patch(candidate, patch).model_dump()
                return
            data = apply_wall_detail(
                candidate, patch, findings, views, alignment
            ).model_dump()
            validate_access(candidate.model_dump(), data)
            checks = compare(data)
            remaining = combine_wall_observations(checks[0], checks[1] if audit else [])
            for target in findings:
                span = LineString(target["span_px"]).buffer(4)
                if any(
                    span.intersection(LineString(f["span_px"])).length >= 8
                    for f in remaining
                ):
                    raise StructureError("missing_wall_unresolved", diagnostic("missingWallUnresolved"))
            for old, new in zip(baseline, checks):
                if any(
                    f["blocking"] and f["code"] != "missing_wall" and f not in old
                    for f in new
                ):
                    raise StructureError("new_conflict", diagnostic("new_conflict"))
            validated = data

        alignment["local_repair"] = {
            "status": "needs_review",
            "attempted": True,
            "targets": findings,
            "revision": structure_hash(candidate),
        }
        try:
            async with timeout_scope(settings.review_timeout, settings.codex_timeout):
                _, trace = await run_agent(
                    {**state, "layout": candidate.model_dump()},
                    "wall_detail",
                    "floorplan-review",
                    LayoutReviewPatch,
                    {
                        "task": (
                            "Review only the listed wall spans. The first image is the full plan, "
                            "followed by crops in image_views order. Preserve doors, windows, open "
                            "passages and unrelated structures. Only add or extend walls supported "
                            "by clear image evidence and leave warnings empty for confirmed repairs. "
                            "When uncertain, preserve the original structure and explain in warnings."
                        ),
                        "layout": layout_input(candidate),
                        "base_revision": structure_hash(candidate),
                        "local_findings": findings,
                        "image_views": views,
                        "origin_px": alignment["origin_px"],
                        "meters_per_pixel": alignment["meters_per_pixel"],
                    },
                    validate_detail,
                    artifact="wall-detail-patch",
                    reference_images=images,
                )
            return validated, trace
        except (ValueError, TimeoutError, CodexError, ConnectionError) as exc:
            require_account_access(exc)
            return None

    return repair_structure_regions, repair_wall_spans
