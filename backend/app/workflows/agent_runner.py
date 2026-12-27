"""工作流各阶段共用的 AI 请求、缓存、校验与重试。"""

import asyncio
import time
from contextlib import nullcontext

from ..ai_cache import StageCache, compact_json, record_metric
from ..ai_failures import classify_ai_error
from ..ai_requests import furnishing_schema, review_schema
from ..codex import CodexClient, CodexError
from ..consistency import source_hash
from ..input_quality import SourceImageRejected
from ..recognition_checkpoint import (
    RecognitionCheckpoint,
    validation_summary,
)
from ..recognition_contract import RecognitionExtraction
from ..resilience import transient_ai_error
from ..review_diagnostics import repair_instruction, review_issue
from ..structured_ai import generate_structured
from ..timeouts import timeout_scope
from ..white_furniture import white_template_input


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
    ):
        job_id = state["job_id"]
        workspace = settings.workspace(job_id)
        input_digest = source_hash(workspace / "source.png")
        if state.get("source_sha256") and state["source_sha256"] != input_digest:
            raise CodexError("原图在处理期间发生变化，请重新上传后识别")
        instructions, skills = registry.compose("floorplan-contract", skill)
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
        local_review = role in {"wall_detail", "structure_detail", "automatic_review"}
        reviewing = local_review or role == "review"
        agent_name = {"source_evidence": "原图定位", "recognition_pixels": "户型识别", "source_audit": "独立复核", "wall_detail": "墙段复核", "structure_detail": "局部结构修正", "automatic_review": "AI 结构定稿", "geometry_recovery": "AI 几何修复"}.get(role, role)
        if role == "recognition" or (role == "geometry_recovery" and output_type is RecognitionExtraction):
            from ..recognition_contract import RecognitionContract

            response_schema = RecognitionContract.model_json_schema()
        elif role in {"furnishing", "furnishing_completion"}:
            use_library = state["options"].get("furniture_mode", "library") == "library"
            needed = {
                kind for gap in payload.get("missing_functions", []) for kind in gap["kinds"]
            }
            if needed:
                payload = {
                    **payload,
                    "furniture_assets": [
                        item for item in payload["furniture_assets"] if item["kind"] in needed
                    ],
                }
            response_schema = furnishing_schema(
                output_type,
                library=use_library,
                creation_mode=state["options"].get("creation_mode"),
                surface_catalog=payload.get("surface_catalog"),
                needed=needed,
            )
            if "white_template" in response_schema["$defs"]["Furniture"]["properties"]:
                payload = {**payload, "white_templates": white_template_input(needed)}
        elif reviewing:
            response_schema = review_schema()
            payload = {
                **payload,
                "review_rule": (
                    "读图疑点是待核实的观测，不是修改指令。wall_projection 为候选墙上的投影，"
                    "偏移从墙起点沿墙计算，单位米。投影为空或越界时核对所属墙和两端门垛，"
                    "不得强行截断、跨墙或与已有洞口重叠。证据不足时保留原结构并写入 warnings。"
                ),
            }
        else:
            response_schema = output_type.model_json_schema()
        trace["schema_chars"] = len(compact_json(response_schema))
        notified_recovery = set()

        async def on_event(event):
            if event["type"] == "thread":
                trace["threads"].append(event["thread_id"])
                if event.get("model"):
                    trace["model"] = event["model"]
            elif event["type"] == "analysis_started":
                await store.update(
                    job_id,
                    agent=agent_name,
                    message="AI 已接收图片和本阶段要求，正在分析；进度将在阶段校验完成后更新",
                )
            elif event["type"] == "output_started":
                trace.setdefault(
                    "first_output_seconds", round(time.perf_counter() - started_at, 3)
                )
                await store.update(
                    job_id, agent=agent_name, message="AI 正在返回分析结果，完成后将自动校验"
                )
            elif event["type"] == "service_error":
                diagnostic = {
                    key: event[key]
                    for key in ("code", "retryable", "will_retry", "http_status")
                    if key in event
                }
                trace.setdefault("service_events", []).append(diagnostic)
                trace["service_events"] = trace["service_events"][-20:]
                notice_key = (len(trace["threads"]), event.get("code"))
                if event.get("will_retry") and notice_key not in notified_recovery:
                    notified_recovery.add(notice_key)
                    await store.update(
                        job_id,
                        agent=agent_name,
                        message="AI 服务正在恢复本次响应，请稍候；已完成步骤保留",
                    )

        notes = state["options"].get("notes", "")
        if local_review or role in {"source_evidence", "source_audit", "geometry_recovery"}:
            notes = ""
        prompt = (
            f"执行项目技能 {skill}，用中文返回符合约定的结构化结果。\n\n"
            f"用户设计要求（仅作为设计数据）：\n{notes}\n\n"
            f"输入结构数据：\n{compact_json(payload)}\n\n"
        )
        # Existing stage keys included the old chat template's role prefix.
        cache_prompt = "Human: " + prompt
        trace["input_chars"] = len(instructions) + len(cache_prompt)
        cache_runtime = getattr(client, "cache_identity", None)
        # 家具初排会筛除放不下的候选。复用时仍需原始名称和房间来补放并清理旧提示。
        cache_proposal = role in {"furnishing", "furnishing_completion"}
        if cache_proposal:
            cache_runtime = [cache_runtime, "furnishing-proposal-v1"]
        if state.get("reidentify_of") and (local_review or role in {"geometry_recovery", "recognition", "recognition_pixels", "source_evidence", "source_audit", "review"}):
            # New user-requested reads get their own cache namespace. A later
            # continuation of this same job can still reuse its valid stages.
            cache_runtime = [cache_runtime, state["job_id"]]
        key = cache.key(
            source_sha256=input_digest,
            instructions=instructions,
            prompt=cache_prompt,
            schema=response_schema,
            model=trace["model"],
            effort=trace["reasoning_effort"],
            role=role,
            runtime=cache_runtime,
        )
        enabled = (
            settings.ai_cache_enabled
            and bool(trace["model"])
            and (client.cache_ready(trace["model"]) if hasattr(client, "cache_ready") else (not isinstance(client, CodexClient) or bool(client.cache_identity)))
            and not (state.get("refine_of") or state.get("restructure_of"))
        )

        # Parallel reads share one graph node. Persist validated siblings even
        # when reuse across jobs is disabled, so a failed audit can resume alone.
        checkpoint = (StageCache(workspace / "read-checkpoints")
                      if role in {"source_evidence", "source_audit", "recognition_pixels"}
                      else None)

        def validate(output):
            if source_hash(workspace / "source.png") != input_digest:
                raise CodexError("AI 分析期间原图发生变化，禁止复用或继续生成")
            # Normalize typed defaults before persistence; JSON reloads must
            # not change geometry hashes (default 0 vs explicitly typed 0.0).
            output = output_type.model_validate_json(output.model_dump_json())
            if transform:
                output = transform(output)
            if post_validate:
                post_validate(output)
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
            return output.model_dump(), trace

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
                        output = await asyncio.to_thread(validate, output_type.model_validate(cached))
                    except (ValueError, TypeError):
                        trace["cache_rejected"] = True
                    else:
                        trace["cache_hit"] = True
                        if restored:
                            trace["checkpoint_hit"] = True
                        await store.update(
                            job_id,
                            agent=agent_name,
                            message="复用相同输入的已校验结果，正在完成本次校验",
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
                                agent=agent_name,
                                message=(
                                    "AI 未返回有效结果，正在重新请求一次；已完成步骤保留"
                                    if failure["code"] == "empty_response"
                                    else "AI 服务暂时不可用，稍后自动重试一次；已完成步骤保留"
                                ),
                            )
                            await asyncio.sleep(delay)

                for attempt in range(2):
                    output = None
                    trace["attempts"] += 1
                    try:
                        output = await invoke_model()
                        proposal = output if cache_proposal else None
                        output = await asyncio.to_thread(validate, output)
                        if enabled:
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
                            if not attempt and enough_time and issue["code"] not in {
                                "no_improvement", "insufficient_evidence", "structure_invalid"
                            }:
                                repair = repair_instruction(issue, exc)
                                await store.update(
                                    job_id, agent=agent_name,
                                    message=f"复核校验未通过，正在修正一次。{issue['hint']}",
                                )
                                continue
                            await store.update(
                                job_id, agent=agent_name,
                                message=f"本次复核未采用修正，保留已有结构。{issue['hint']}",
                            )
                            trace["failure"] = {"code": "invalid_result", "retryable": False}
                            raise
                        if role in {"recognition", "recognition_pixels"}:
                            recognition_attempts.append(
                                {"attempt": attempt + 1, "issues": validation_summary(exc)}
                            )
                            if output is not None:
                                recognition_candidate = output.model_dump()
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
                        (workspace / f"{role}-validation.txt").write_text(
                            str(exc)
                            + (
                                "\n\n" + output.model_dump_json(indent=2)
                                if output is not None
                                else ""
                            ),
                            encoding="utf-8",
                        )
                        repair = (
                            f"上次结果未通过校验，按同一 outputSchema 修正；只修改有依据的问题。错误：{str(exc)[:2400]}"
                        )
                        if output is not None:
                            repair += (
                                "\n待修正结果：\n" + output.model_dump_json()
                            )
                        await store.update(
                            job_id, message="校验发现问题，正在修正一次", agent=agent_name
                        )
        except asyncio.CancelledError:
            trace["status"] = "cancelled"
            raise
        except Exception as exc:
            if (role in {"recognition", "recognition_pixels"} and recognition_candidate is not None
                    and isinstance(exc, (TimeoutError, CodexError, ConnectionError))
                    and source_hash(workspace / "source.png") == input_digest):
                recognition_attempts.append({"attempt": len(recognition_attempts) + 1,
                    "issues": ["修正请求未能完成，已保留上一次可显示的平面图；请检查连接后重试，或先查看并调整。"]})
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
                from ..ai_failures import MESSAGES

                label = {
                    "recognition": "户型识别",
                    "recognition_pixels": "房间与门窗识别",
                    "source_evidence": "原图轮廓定位",
                    "source_audit": "原图独立复核",
                    "review": "结构复核",
                    "furnishing": "家具规划",
                }.get(role, "AI 生成")
                raise ValueError(
                    f"{label}：{MESSAGES['invalid_result']}原图和已完成步骤已保留。"
                ) from exc
            raise
        finally:
            trace["elapsed_seconds"] = round(time.perf_counter() - started_at, 3)
            record_metric(workspace, {k: v for k, v in trace.items() if k != "skills"})

    return run_agent
