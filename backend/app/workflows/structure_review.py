"""独立读图复核、证据比对及自动审核。"""

import asyncio
import json

from ..ai_contracts import (
    LayoutReviewPatch,
    apply_review_patch,
)
from ..ai_failures import require_account_access
from ..ai_requests import layout_input
from ..architecture import structure_issues, validate_generated_structure
from ..automatic_review import (
    apply_evidence_patch,
    combined_review_context,
    covered_by_local_review,
    merged_findings,
)
from ..codex import CodexError
from ..consistency import source_hash, structure_hash
from ..public_errors import diagnostic, message_entry, message_list, unique_messages
from ..resilience import transient_ai_error
from ..review_diagnostics import StructureError
from ..schemas import (
    Layout,
)
from ..source_evidence import (
    SourceEvidence,
    alignment_from_evidence,
    compare_source,
    save_alignment,
    update_comparison,
    validate_evidence,
)
from ..store import message_fields
from ..timeouts import timeout_scope
from .warnings import document_messages, review_message


def review_summary(code, count=None):
    fields = message_fields(code, count)
    fields["summary"] = fields.pop("message")
    return fields


def review_notes(notes, leading=None):
    entries = [review_message(leading)] if leading else []
    entries.extend(notes)
    return message_list("notes", unique_messages(entries))


def create_review_steps(settings, store, run_agent):
    async def review(state):
        if (
            state.get("source_alignment")
            and state["options"].get("recognition_mode") == "precise"
        ):
            return await independent_review(state)
        await store.update(
            state["job_id"],
            stage_code="review_spaces",
            progress=40,
            agent_code="reviewAgent",
            message_code="review",
        )
        candidate = Layout.model_validate(state["layout"])
        payload = {
            "base_revision": structure_hash(candidate),
            "layout": layout_input(candidate),
            "local_findings": structure_issues(candidate),
        }
        try:
            async with timeout_scope(settings.review_timeout, settings.codex_timeout):
                patch, trace = await run_agent(
                    state,
                    "review",
                    "floorplan-review",
                    LayoutReviewPatch,
                    payload,
                    lambda proposed: apply_review_patch(candidate, proposed),
                    artifact="review-patch",
                )
        except (TimeoutError, ValueError, CodexError, ConnectionError) as exc:
            if isinstance(
                exc, (CodexError, ConnectionError)
            ) and not transient_ai_error(exc):
                raise
            validate_generated_structure(candidate)
            status = "timed_out" if isinstance(exc, TimeoutError) else "incomplete"
            code = "reviewTimeout" if status == "timed_out" else "reviewIncomplete"
            event = message_fields(code)
            messages = document_messages(candidate.warnings, state.get("layout_messages", []))
            messages = unique_messages([*messages, event])[:30]
            candidate.warnings = [entry["message"] for entry in messages]
            await store.update(state["job_id"], agent_code="reviewAgent", message_code=code)
            return {
                "layout": candidate.model_dump(),
                "layout_messages": messages,
                "ai_review": {"status": status, **event},
            }
        layout = apply_review_patch(candidate, patch)
        (settings.workspace(state["job_id"]) / "review.json").write_text(
            layout.model_dump_json(indent=2), encoding="utf-8"
        )
        return {
            "layout": layout.model_dump(),
            "layout_messages": document_messages(layout.warnings, state.get("layout_messages", [])),
            "agents": [trace],
            "ai_review": {
                "status": "completed",
                "method": "validated_patch",
                "summary": patch["summary"],
            },
        }

    async def prepare_audit(state, size, views, images):
        async def read():
            return await run_agent(
                state,
                "source_audit",
                "floorplan-source-evidence",
                SourceEvidence,
                {
                    "image_size": list(size),
                    "image_views": views,
                    "task": (
                        "Read source pixels independently, without relying on previous results. "
                        "The first image is the full plan, followed by crops listed in image_views. "
                        "Add each crop's top-left offset to its local coordinates and return all points "
                        "in full-image pixels. Match dimensions to the two endpoints of actual dimension "
                        "lines. Convert inches at 0.0254 m per inch. Omit illegible dimensions."
                    ),
                },
                lambda output: validate_evidence(output, size),
                reference_images=images,
            )

        # Both attempts share one deadline, even if the pixel read finishes first.
        async with timeout_scope(settings.review_timeout, settings.codex_timeout):
            try:
                data, trace = await read()
            except (ConnectionError, CodexError) as exc:
                if not transient_ai_error(exc):
                    raise
                await store.update(
                    state["job_id"], message_code="retryReview"
                )
                data, trace = await read()
        return {"status": "completed", "data": data, "trace": trace}

    async def independent_review(state):
        workspace = settings.workspace(state["job_id"])
        size = (
            state["source_alignment"]["image_width"],
            state["source_alignment"]["image_height"],
        )
        await store.update(
            state["job_id"],
            stage_code="compare_source",
            progress=40,
            message_code="audit",
            agent_code="auditAgent",
        )
        prepared = state.get("prepared_audit")
        try:
            saved_alignment = state["source_alignment"]
            views = saved_alignment.get("audit_views", saved_alignment.get("views", []))
            prefix = (
                "independent-audit"
                if "audit_views" in saved_alignment
                else "recognition-detail"
            )
            images = [workspace / f"{prefix}-{i + 1}.png" for i in range(len(views))]
            if not all(path.is_file() for path in images):
                views, images = [], []
            if saved_alignment.get("source_sha256") != source_hash(
                workspace / "source.png"
            ):
                raise CodexError(diagnostic("sourceChanged"))
            if prepared and prepared.get("exhausted"):
                raise CodexError("Source review already completed")
            if not prepared or prepared["status"] != "completed":
                prepared = await prepare_audit(state, size, views, images)
            audit = SourceEvidence.model_validate(prepared["data"])
            validate_evidence(audit, size)
            previous = state["source_alignment"]
            if prepared.get("comparison") and prepared.get(
                "revision"
            ) == structure_hash(state["layout"]):
                comparison = prepared["comparison"].copy()
            else:
                comparison = await asyncio.to_thread(
                    compare_source,
                    state["layout"],
                    audit,
                    previous,
                    source=workspace / "source.png",
                )
            comparison["findings"] = merged_findings(
                previous["findings"], comparison["findings"]
            )
            alignment = update_comparison(previous, comparison, independent=True)
            audit_scale = alignment_from_evidence(audit, size)
            if (
                audit_scale["scale_basis"]["anchor_count"]
                and abs(
                    audit_scale["meters_per_pixel"] / alignment["meters_per_pixel"] - 1
                )
                > 0.05
            ):
                alignment["scale_uncertain"] = True
                alignment["findings"].append(
                    {
                        "code": "dimension_disagreement",
                        "message": diagnostic("scaleDisagreement"),
                        "blocking": True,
                    }
                )
            alignment["audit_outline"] = audit.outline_px
            issues = [f["message"] for f in alignment["findings"]]
            needs_resolution = any(f["blocking"] for f in alignment["findings"])
            report = {
                "status": "needs_review" if needs_resolution else "completed",
                "method": "independent_source_comparison",
                **({"summary": "；".join(issues)} if issues else review_summary("sourceCompared")),
            }
            agents = [prepared["trace"]]
        except (TimeoutError, ValueError, CodexError, ConnectionError) as exc:
            require_account_access(exc)
            alignment = state["source_alignment"]
            report = {
                "status": "incomplete",
                "method": "independent_source_comparison",
                **message_fields("sourceIncomplete"),
            }
            agents = []
        save_alignment(workspace, alignment)
        result = {
            "source_alignment": alignment,
            "ai_review": report,
            "agents": agents,
            **({"prepared_audit": prepared} if prepared else {}),
        }

        if any(f["code"] == "dimension_disagreement" for f in alignment["findings"]):
            layout = state["layout"]
            note = diagnostic("scaleEstimate")
            existing = document_messages(layout.get("warnings", []), state.get("layout_messages", []))
            messages = unique_messages([message_entry(note), *existing])[:30]
            result["layout"] = {
                **layout,
                "scale_note": note,
                "warnings": [entry["message"] for entry in messages],
                "dimension_basis": {**(layout.get("dimension_basis") or {}), "inconsistent": True},
            }
            result["layout_messages"] = messages
        return result

    async def automatic_review(state):
        workspace = settings.workspace(state["job_id"])
        candidate = Layout.model_validate(state["layout"])
        if not candidate.rooms or not candidate.walls:
            raise ValueError(diagnostic("unbuildableRepair"))
        checkpoint = state.get("recognition_review") or {}
        previous = state.get("ai_review") or {}
        await store.update(
            state["job_id"],
            stage_code="finalize_structure",
            progress=42,
            agent_code="structureAgent",
            message_code="finalize",
        )
        alignment = state.get("source_alignment")
        findings = (alignment or {}).get("findings", [])
        if covered_by_local_review(state):
            retained = alignment["local_repair"]["status"] == "retained"
            incomplete = not retained or previous.get("status") == "incomplete"
            notes = [message_entry(f["message"]) for f in findings if f["blocking"]]
            return {
                "ai_review": {
                    "status": "incomplete" if incomplete else "estimated",
                    "method": "automatic_resolution",
                    **review_summary("uncertain"),
                    **review_notes(notes, previous if previous.get("message") else None),
                },
                "recognition_review": {},
                "agents": [],
            }
        agents = []
        status = previous.get("status")
        selected, selected_alignment = candidate, alignment
        images, detail_context = combined_review_context(
            alignment, workspace, candidate
        )

        def validate_decision(patch):
            nonlocal selected, selected_alignment
            selected, selected_alignment = apply_evidence_patch(
                state, workspace, candidate, patch
            )
            if (not patch.warnings and structure_hash(selected) == structure_hash(candidate)
                    and any(f["blocking"] and f["code"] == "outline_mismatch" and f.get("box")
                            for f in findings)):
                raise StructureError("outline_unresolved", diagnostic("outlineUnresolved"))

        try:
            async with timeout_scope(settings.review_timeout, settings.codex_timeout):
                patch, trace = await run_agent(
                    state,
                    "automatic_review",
                    "floorplan-review",
                    LayoutReviewPatch,
                    {
                        "task": (
                            "Resolve remaining doubts against the source. Make minimal changes only "
                            "with clear evidence. Otherwise keep the buildable structure and record "
                            "estimates in warnings."
                        ),
                        "layout": layout_input(candidate),
                        "base_revision": structure_hash(candidate),
                        "local_findings": findings,
                        "geometry_checks": structure_issues(candidate),
                        "prior_attempts": checkpoint.get("attempts", []),
                        "adjustments": checkpoint.get("adjustments", []),
                        "origin_px": (alignment or {}).get("origin_px"),
                        "meters_per_pixel": (alignment or {}).get("meters_per_pixel"),
                        **detail_context,
                    },
                    validate_decision,
                    reference_images=images,
                )
            changed = structure_hash(selected) != structure_hash(candidate)
            candidate, alignment = selected, selected_alignment
            agents.append(trace)
            unresolved = [
                f for f in (alignment or {}).get("findings", []) if f["blocking"]
            ]
            if previous.get("status") in {"incomplete", "timed_out"}:
                summary_fields = review_summary("partial")
            elif unresolved or patch["warnings"]:
                status = "estimated"
                if unresolved:
                    summary_fields = review_summary(
                        "correctedWithDifferences" if changed else "keptWithDifferences",
                        len(unresolved),
                    )
                else:
                    summary_fields = review_summary("correctedEstimate" if changed else "keptEstimate")
            else:
                status = "completed"
                summary_fields = {"summary": patch["summary"]}
        except (TimeoutError, ValueError, CodexError, ConnectionError) as exc:
            require_account_access(exc)
            status = "incomplete"
            summary_fields = review_summary("unchanged")
        notes = list(checkpoint.get("adjustments_entries", []))
        notes.extend(
            message_entry(f["message"]) for f in (alignment or {}).get("findings", []) if f["blocking"]
        )
        report = {
            "status": status,
            "method": "automatic_resolution",
            "blocking_before": sum(bool(f["blocking"]) for f in findings),
            "blocking_after": sum(bool(f["blocking"]) for f in (alignment or {}).get("findings", [])),
            "structure_changed": structure_hash(candidate) != structure_hash(state["layout"]),
            **summary_fields,
            **review_notes(notes, summary_fields if status != "completed" else None),
        }
        layout = candidate.model_dump()
        (workspace / "recognition.json").write_text(
            json.dumps(layout, ensure_ascii=False), encoding="utf-8"
        )
        (workspace / "recognition-meta.json").write_text(
            json.dumps(
                {
                    "source_sha256": source_hash(workspace / "source.png"),
                    "structure_hash": structure_hash(candidate),
                }
            ),
            encoding="utf-8",
        )
        if alignment:
            save_alignment(workspace, alignment)
        return {
            "layout": layout,
            "layout_messages": document_messages(candidate.warnings, state.get("layout_messages", [])),
            "ai_review": report,
            "recognition_review": {},
            "agents": agents,
            **({"source_alignment": alignment} if alignment else {}),
        }

    return prepare_audit, review, automatic_review
