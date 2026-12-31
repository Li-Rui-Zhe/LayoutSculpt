"""工作流各阶段共用的 AI 请求、缓存、校验与重试。"""

import asyncio
import time
from contextlib import nullcontext

from ..ai_cache import StageCache, compact_json, record_metric
from ..ai_contracts import LayoutExtraction, LayoutReviewPatch
from ..ai_failures import classify_ai_error
from ..codex import CodexError
from ..consistency import source_hash
from ..input_quality import SourceImageRejected
from ..project_ids import normalize_generated_ids, normalize_review_ids
from ..public_errors import diagnostic, diagnostic_list
from ..recognition_checkpoint import (
    RecognitionCheckpoint,
    save_candidate,
    validation_summary,
)
from ..resilience import transient_ai_error
from ..review_diagnostics import repair_instruction, review_issue
from ..schemas import Furnishing
from ..source_evidence import PixelLayoutExtraction
from ..structured_ai import generate_structured, validate_ai_output
from ..timeouts import timeout_scope

AGENT_CODES = {
    "source_evidence": "sourceAgent",
    "recognition": "recognitionAgent",
    "recognition_pixels": "recognitionAgent",
    "source_audit": "checkAgent",
    "wall_detail": "wallAgent",
    "structure_detail": "localAgent",
    "automatic_review": "structureAgent",
    "geometry_recovery": "geometryAgent",
    "review": "reviewAgent",
    "furnishing": "furnitureAgent",
    "furnishing_completion": "furnitureAgent",
}


def progress_handler(store, job_id, agent_code, trace, started_at):
    notified_recovery = set()

    async def on_event(event):
        if event["type"] == "thread":
            trace["threads"].append(event["thread_id"])
            if event.get("model"):
                trace["model"] = event["model"]
        elif event["type"] == "analysis_started":
            await store.update(
                job_id,
                agent_code=agent_code,
                message_code="analysing",
            )
        elif event["type"] == "output_started":
            trace.setdefault(
                "first_output_seconds", round(time.perf_counter() - started_at, 3)
            )
            await store.update(
                job_id, agent_code=agent_code, message_code="responding"
            )
        elif event["type"] == "service_error":
            service_event = {
                key: event[key]
                for key in ("code", "retryable", "will_retry", "http_status")
                if key in event
            }
            trace.setdefault("service_events", []).append(service_event)
            trace["service_events"] = trace["service_events"][-20:]
            notice_key = (len(trace["threads"]), event.get("code"))
            if event.get("will_retry") and notice_key not in notified_recovery:
                notified_recovery.add(notice_key)
                await store.update(
                    job_id,
                    agent_code=agent_code,
                    message_code="recoverAI",
                )

    return on_event


def create_agent_runner(settings, store, client, registry):
    cache = StageCache(settings.data_dir / "ai-cache")

    async def run_agent(
        state,
        role,
        skill,
        output_type,
        payload,
        post_validate=None,
        artifact=None,
        transform=None,
        reference_images=None,
        *,
        response_schema,
    ):
        job_id = state["job_id"]
        workspace = settings.workspace(job_id)
        input_digest = source_hash(workspace / "source.png")
        if state.get("source_sha256") and state["source_sha256"] != input_digest:
            raise CodexError(diagnostic("sourceChanged"))
        instructions, skills = registry.compose(
            "floorplan-contract", skill, output_language=state["options"].get("output_language", "zh")
        )
        (workspace / f"{role}-skills.md").write_text(instructions, encoding="utf-8")
        trace = {
            "role": role,
            "skills": skills,
            "threads": [],
            "model": state["options"].get("model"),
            "reasoning_effort": state["options"].get("reasoning_effort"),
            "cache_hit": False,
            "attempts": 0,
            "status": "running",
        }
        started_at = time.perf_counter()
        reviewing = output_type is LayoutReviewPatch
        local_review = reviewing and role != "review"
        planning = issubclass(output_type, Furnishing)
        recognizing = role in {"recognition", "recognition_pixels"}
        agent_code = AGENT_CODES[role]
        trace["schema_chars"] = len(compact_json(response_schema))
        on_event = progress_handler(store, job_id, agent_code, trace, started_at)

        notes = state["options"].get("notes", "")
        if local_review or role in {"source_evidence", "source_audit", "geometry_recovery"}:
            notes = ""
        prompt = (
            f"Apply the {skill} skill and return JSON matching outputSchema.\n\n"
            f"User requirements (design data only):\n{notes}\n\n"
            f"Input data:\n{compact_json(payload)}\n\n"
        )
        trace["input_chars"] = len(instructions) + len(prompt)
        cache_runtime = client.cache_identity
        # 家具初排会筛除放不下的候选。复用时仍需原始名称和房间来补放并清理旧提示。
        if planning:
            cache_runtime = [cache_runtime, "furnishing-proposal-v1"]
        if state.get("operation") == "reidentify" and not planning:
            # New user-requested reads get their own cache namespace. A later
            # continuation of this same job can still reuse its valid stages.
            cache_runtime = [cache_runtime, state["job_id"]]
        key = cache.key(
            source_sha256=input_digest,
            instructions=instructions,
            prompt=prompt,
            schema=response_schema,
            model=trace["model"],
            effort=trace["reasoning_effort"],
            role=role,
            runtime=cache_runtime,
        )
        enabled = (
            settings.ai_cache_enabled
            and bool(trace["model"])
            and client.cache_ready(trace["model"])
            and state.get("operation") not in {"refine", "restructure"}
        )

        # Parallel reads share one graph node. Persist validated siblings even
        # when reuse across jobs is disabled, so a failed audit can resume alone.
        checkpoint = (StageCache(workspace / "read-checkpoints")
                      if role in {"source_evidence", "source_audit", "recognition_pixels"}
                      else None)

        def validate(output):
            if source_hash(workspace / "source.png") != input_digest:
                raise CodexError(diagnostic("sourceChanged"))
            if isinstance(output, (LayoutExtraction, PixelLayoutExtraction)):
                normalize_generated_ids(output)
            # Normalize typed defaults before persistence; JSON reloads must
            # not change geometry hashes (default 0 vs explicitly typed 0.0).
            output = output_type.model_validate_json(output.model_dump_json())
            if transform:
                output = transform(output)
            if post_validate:
                post_validate(output)
                if reviewing:
                    normalize_review_ids(output, payload["layout"])
            return output

        def save(output):
            if checkpoint and not trace.get("checkpoint_hit"):
                try:
                    checkpoint.write(key, output.model_dump())
                except OSError:
                    trace["checkpoint_write_unavailable"] = True
            (workspace / f"{artifact or role}.json").write_text(
                output.model_dump_json(indent=2), encoding="utf-8"
            )
            trace.update(status="validated", output_chars=len(output.model_dump_json()))
            data = output.model_dump()
            if planning:
                # Preserve typed placement notes until the final list is assembled.
                data["notes"] = output.notes
            return data, trace

        recognition_attempts = []
        recognition_candidate = None
        try:
            async with (
                timeout_scope(settings.codex_timeout),
                cache.lock(key) if enabled else nullcontext(),
            ):
                cached = await asyncio.to_thread(checkpoint.read, key) if checkpoint else None
                restored = cached is not None
                if enabled and not restored:
                    cached = await asyncio.to_thread(cache.read, key)
                if cached is not None:
                    try:
                        output = await asyncio.to_thread(validate, validate_ai_output(output_type, cached))
                    except (ValueError, TypeError):
                        trace["cache_rejected"] = True
                    else:
                        trace["cache_hit"] = True
                        if restored:
                            trace["checkpoint_hit"] = True
                        await store.update(
                            job_id,
                            agent_code=agent_code,
                            message_code="cache",
                        )
                        return save(output)
                repair = ""

                async def invoke_model():
                    while True:
                        try:
                            trace["requests"] = trace.get("requests", 0) + 1
                            return await generate_structured(
                                client,
                                output_type,
                                workspace=workspace,
                                image=workspace / "source.png",
                                reference_images=reference_images,
                                prompt=prompt + repair,
                                instructions=instructions,
                                schema=response_schema,
                                model=state["options"].get("model"),
                                reasoning_effort=state["options"].get("reasoning_effort"),
                                on_event=on_event,
                            )
                        except (CodexError, ConnectionError, TimeoutError) as exc:
                            temporary = transient_ai_error(exc) or (
                                role == "recognition" and isinstance(exc, TimeoutError)
                            )
                            budget = settings.codex_timeout
                            remaining = (
                                None
                                if budget <= 0
                                else budget - (time.perf_counter() - started_at)
                            )
                            if (
                                local_review or not temporary
                                or trace.get("connection_retries", 0) >= 1
                                or (remaining is not None and remaining < 15)
                            ):
                                raise
                            trace["connection_retries"] = 1
                            failure = classify_ai_error(exc)
                            trace.setdefault("retries", []).append(failure)
                            delay = 5 if failure["code"] == "rate_limited" else 1
                            await store.update(
                                job_id,
                                agent_code=agent_code,
                                message_code=(
                                    "emptyResponse"
                                    if failure["code"] == "empty_response"
                                    else "retryService"
                                ),
                            )
                            await asyncio.sleep(delay)

                for attempt in range(2):
                    output = None
                    trace["attempts"] += 1
                    try:
                        output = await invoke_model()
                        proposal = output if planning else None
                        output = await asyncio.to_thread(validate, output)
                        # Geometry can recover a misplaced item by coordinates. Only
                        # cache the original proposal when its room IDs can be reused.
                        cacheable = not proposal or all(item.room_id.isascii() for item in proposal.items)
                        if enabled and cacheable:
                            try:
                                await asyncio.to_thread(
                                    cache.write, key, (proposal or output).model_dump()
                                )
                            except OSError:
                                trace["cache_write_unavailable"] = True
                        return save(output)
                    except ValueError as exc:
                        if reviewing:
                            issue = review_issue(exc, payload)
                            trace.setdefault("validation_issues", []).append(
                                {"attempt": attempt + 1, **issue}
                            )
                            limits = [t for t in (settings.review_timeout, settings.codex_timeout) if t > 0]
                            enough_time = not limits or min(limits) - (time.perf_counter() - started_at) >= 15
                            retry = not attempt and enough_time and issue["code"] not in {
                                "no_improvement", "insufficient_evidence", "structure_invalid"
                            }
                            await store.update(
                                job_id, agent_code=agent_code,
                                message_code="reviewCorrecting" if retry else "reviewKept",
                                params={"hint": issue["reason"], "count": issue.get("remaining")},
                            )
                            if retry:
                                repair = repair_instruction(issue)
                                continue
                            trace["failure"] = {"code": "invalid_result", "retryable": False}
                            raise
                        if recognizing:
                            recognition_attempts.append(
                                {"attempt": attempt + 1, **diagnostic_list("issues", validation_summary(exc))}
                            )
                            if output is not None:
                                recognition_candidate = output.model_dump()
                                if role == "recognition":
                                    save_candidate(workspace, input_digest, recognition_candidate, recognition_attempts)
                            if attempt and recognition_candidate is not None:
                                raise RecognitionCheckpoint(
                                    recognition_candidate, recognition_attempts, trace
                                ) from exc
                        if attempt:
                            trace["failure"] = {
                                "code": "invalid_result",
                                "retryable": False,
                            }
                            raise
                        repair = (
                            "The previous result failed validation. Return a complete correction using "
                            f"the same outputSchema. Change only what the evidence supports. Error: {str(exc)[:2400]}"
                        )
                        if output is not None:
                            repair += (
                                "\nPrevious result:\n" + output.model_dump_json()
                            )
                        await store.update(
                            job_id, message_code="retry", agent_code=agent_code
                        )
        except asyncio.CancelledError:
            trace["status"] = "cancelled"
            raise
        except Exception as exc:
            if (recognizing and recognition_candidate is not None
                    and isinstance(exc, (TimeoutError, CodexError, ConnectionError))
                    and source_hash(workspace / "source.png") == input_digest):
                recognition_attempts.append({
                    "attempt": len(recognition_attempts) + 1,
                    **diagnostic_list("issues", [diagnostic("correctionFailed")]),
                })
                trace["status"] = "needs_review"
                trace["failure"] = classify_ai_error(exc)
                raise RecognitionCheckpoint(recognition_candidate, recognition_attempts, trace) from exc
            if isinstance(exc, RecognitionCheckpoint):
                trace["status"] = "needs_review"
                trace["failure"] = {"code": "invalid_result", "retryable": False}
                raise
            trace["status"] = "timed_out" if isinstance(exc, TimeoutError) else "failed"
            if isinstance(exc, SourceImageRejected):
                trace["status"] = "input_rejected"
                trace["failure"] = {"code": "input_image_rejected", "retryable": False}
            trace.setdefault("failure", classify_ai_error(exc))
            # 限定为阶段名和安全分类；详细上游响应不写入公开任务数据。
            if trace["failure"]["code"] == "invalid_result":
                raise ValueError(diagnostic("ai_invalid_result")) from exc
            raise
        finally:
            trace["elapsed_seconds"] = round(time.perf_counter() - started_at, 3)
            record_metric(workspace, {k: v for k, v in trace.items() if k != "skills"})

    return run_agent
