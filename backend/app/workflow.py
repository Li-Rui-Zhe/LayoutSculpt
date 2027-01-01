"""LangGraph 管理户型主流程与检查点，独立任务直接使用异步服务。"""

import asyncio
import json
import operator
from typing import Annotated, Literal, TypedDict

from langgraph.graph import END, START, StateGraph

from .ai_cache import read_metrics
from .ai_contracts import LayoutReviewPatch
from .ai_requests import recognition_request
from .architecture import structure_issues, validate_generated_structure
from .codex import CodexError
from .consistency import source_hash, structure_hash
from .data_schema import SCHEMA_VERSION
from .floorplan_evidence import run_floorplan_evidence
from .modeling import build_model
from .opening_review import outline_pixel_context
from .public_errors import diagnostic
from .quality import finish_design
from .schemas import (
    Layout,
    signed_area,
)
from .source_provenance import Operation
from .workflows.agent_runner import create_agent_runner
from .workflows.delivery import create_delivery_nodes
from .workflows.furnishing_node import create_furnishing_node
from .workflows.recognition_nodes import create_recognition_nodes
from .workflows.runner import JobRunner
from .workflows.warnings import job_warnings

__all__ = ["JobRunner", "State", "create_graph"]


class State(TypedDict, total=False):
    job_id: str
    options: dict
    layout: dict
    layout_messages: list[dict]
    furniture: dict
    furnishing_messages: list[dict]
    agents: Annotated[list[dict], operator.add]
    result: dict
    operation: Operation
    parent_id: str
    preserve_design: bool
    confirmed_structure: bool
    awaiting_review: bool
    confirmation: dict
    ai_review: dict
    source_sha256: str
    source_kind: str
    furnishing_required: bool
    furnishing_failure: str | None
    furnishing_resume: Literal["retry_empty", "complete_missing"]
    design_intent: dict | None
    style_scheme: dict
    render_style: str
    recognition_review: dict
    source_alignment: dict
    source_evidence: dict
    prepared_audit: dict


def create_graph(
    settings,
    store,
    client,
    registry,
    checkpointer,
    model_builder=build_model,
    library=None,
):
    run_agent = create_agent_runner(settings, store, client, registry)
    furnish = create_furnishing_node(settings, store, run_agent, library)
    build, preview, with_preview = create_delivery_nodes(
        settings, store, model_builder, finish_design, furnish
    )

    async def recognition_agent(state, role, skill, output_type, payload, *args, **kwargs):
        schema, payload = recognition_request(output_type, payload)
        operation = run_agent(
            state, role, skill, output_type, payload, *args, response_schema=schema, **kwargs
        )
        if (
            output_type is LayoutReviewPatch
            and state["options"].get("review_mode") == "preview"
            and state.get("layout")
            and not state.get("recognition_review")
        ):
            return await with_preview(state, operation, early=True)
        return await operation

    recognize, review, automatic_review = create_recognition_nodes(
        settings,
        store,
        recognition_agent,
        run_floorplan_evidence=run_floorplan_evidence,
        outline_pixel_context=outline_pixel_context,
    )

    async def prepare_review(state):
        workspace = settings.workspace(state["job_id"])
        if state.get("source_sha256") and state[
            "source_sha256"
        ] != await asyncio.to_thread(source_hash, workspace / "source.png"):
            raise CodexError(diagnostic("sourceChanged"))
        layout = Layout.model_validate(state["layout"])
        if not layout.rooms or not layout.walls:
            raise ValueError(diagnostic("invalidLayout"))
        validate_generated_structure(layout)
        document = {**layout.model_dump(), "schema_version": SCHEMA_VERSION, "furniture": [], "furniture_notes": []}
        (workspace / "structure.json").write_text(
            json.dumps(document, ensure_ascii=False, indent=2), encoding="utf-8"
        )
        (workspace / "review-seed.json").write_text(
            json.dumps({**state, "schema_version": SCHEMA_VERSION, "awaiting_review": False}, ensure_ascii=False),
            encoding="utf-8",
        )
        return {
            "awaiting_review": state["options"].get("review_mode", "manual")
            == "manual",
            "result": {
                "title": layout.title,
                "area": round(abs(signed_area(layout.outline)), 1),
                "room_count": len(layout.rooms),
                "scale_note": layout.scale_note,
                "scale_basis": (state.get("source_alignment") or {}).get("scale_basis"),
                **job_warnings(state, structure_issues(layout)),
                "revision": structure_hash(layout),
                "ai_review": state.get("ai_review", {"status": "not_requested"}),
                **(
                    {
                        "source_alignment_url": f"/api/jobs/{state['job_id']}/artifacts/source-alignment.json"
                    }
                    if state.get("source_alignment")
                    else {}
                ),
                "pipeline_metrics": read_metrics(workspace),
                "parent_id": state.get("parent_id"),
                "operation": state.get("operation"),
                "layout_url": f"/api/jobs/{state['job_id']}/artifacts/structure.json",
            },
        }

    graph = StateGraph(State)
    for name, node in [
        ("recognize", recognize),
        ("review", review),
        ("automatic_review", automatic_review),
        ("prepare_review", prepare_review),
        ("preview", preview),
        ("furnish", furnish),
        ("build", build),
    ]:
        graph.add_node(name, node)

    def after_review(state):
        findings = (state.get("source_alignment") or {}).get("findings", [])
        if state.get("recognition_review") or any(f["blocking"] for f in findings):
            return "automatic_review"
        return "prepare_review"

    def after_recognition(state):
        if state.get("recognition_review") and not state.get("source_alignment"):
            return "automatic_review"
        return "review" if state["options"]["collaboration"] else after_review(state)

    def start_stage(state):
        if state.get("confirmed_structure"):
            return "furnish"
        operation = state.get("operation")
        if operation == "recover":
            return after_review(state)
        if operation == "restructure":
            return "review"
        if operation == "refine":
            return "furnish"
        if operation in {"edit", "rebuild", "import"}:
            return "build"
        return "recognize"

    graph.add_conditional_edges(START, start_stage)
    graph.add_conditional_edges("recognize", after_recognition)
    graph.add_conditional_edges("review", after_review)
    graph.add_edge("automatic_review", "prepare_review")
    graph.add_conditional_edges(
        "prepare_review", lambda state: END if state["awaiting_review"] else "preview"
    )
    graph.add_edge("preview", "build")
    graph.add_edge("furnish", "build")
    graph.add_edge("build", END)
    return graph.compile(checkpointer=checkpointer)
