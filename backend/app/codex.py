"""与参考项目相同的 stdio JSON-RPC 协议；不依赖或修改参考项目源码。"""

import asyncio
import hashlib
import json
import os
import re
import shutil
import subprocess
import time
from collections import deque
from collections.abc import Callable
from copy import deepcopy
from pathlib import Path

from .codex_environment import (
    child_environment,
    environment_mode,
    isolated_args,
    isolated_home,
)
from .config import ROOT, Settings
from .public_errors import diagnostic
from .structured_ai import DESIGN_INSTRUCTIONS
from .timeouts import timeout_scope
from .toolchain_paths import selected_tool


class CodexError(RuntimeError):
    def __init__(self, message, *, detail=None, code=None, http_status=None):
        super().__init__(message)
        self.detail = detail if detail is not None else message
        self.code = code
        self.http_status = http_status


def codex_command_args(command):
    """Use one shell-free launcher for version checks and the app server."""
    if command.lower().endswith(".js"):
        return ["node", command]
    if os.name == "nt" and command.lower().endswith((".cmd", ".ps1")):
        script = Path(command).parent / "node_modules/@openai/codex/bin/codex.js"
        if not script.is_file():
            raise CodexError(diagnostic("codexCommand"))
        return ["node", str(script)]
    return [command]


def codex_command_signature(command):
    args = codex_command_args(command)
    path = Path(args[-1] if len(args) > 1 else (shutil.which(command) or command))
    try:
        stat = path.stat()
        return [str(path.resolve()), stat.st_mtime_ns, stat.st_size]
    except OSError:
        return None


def unsupported_model(error):
    text = str(error).replace("\\", "")
    match = re.search(
        r"The ['\"]([^'\"]+)['\"] model is not supported", text, re.IGNORECASE
    )
    return match.group(1) if match else None


def codex_error_message(error):
    model = unsupported_model(error)
    if model:
        return diagnostic("codexUnsupportedModel", model=model)
    return str(error)


def strict_output_schema(schema: dict) -> dict:
    """Adapt Pydantic JSON Schema for Codex strict structured output.

    Pydantic omits fields with defaults from ``required``. The output API
    instead requires every declared property, including nested definitions.
    Runtime Pydantic validation still enforces the original value limits.
    """
    normalized = deepcopy(schema)

    def visit(value):
        if isinstance(value, list):
            for item in value:
                visit(item)
        elif isinstance(value, dict):
            value.pop("default", None)
            if value.get("type") == "object" or "properties" in value:
                value["required"] = list(value.get("properties", {}))
                value["additionalProperties"] = False
            for item in value.values():
                visit(item)

    visit(normalized)
    return normalized


class CodexClient:
    def __init__(self, settings: Settings):
        self.settings = settings
        self.process = None
        self.pending = {}
        self.threads = {}
        self.counter = 0
        self.lock = asyncio.Lock()
        self.write_lock = asyncio.Lock()
        self.tasks = []
        self.stderr = deque(maxlen=20)
        self.initialized = False
        self.model_catalog = None
        self.model_catalog_at = 0
        self.model_lock = asyncio.Lock()
        self.model_rejections = {}
        self.thread_models = {}
        self.cache_identity = None
        self.service_config = None
        self.active_generations = 0
        self.launch_signature = None
        self.auth_status = "unknown"
        self.command_override = None
        self.environment_override = None
        self.home_override = None
        self.login_completed = None
        self.maintenance = False
        self.maintenance_owner = None

    def cache_ready(self, model):
        return bool(self.cache_identity)

    @property
    def environment_mode(self):
        return self.environment_override or environment_mode(self.settings)

    def environment(self):
        return child_environment(self.settings, self.environment_mode, home=self.home_override)

    def config_cwd(self, workspace):
        if self.environment_mode != "isolated":
            return workspace
        directory = Path(self.home_override or isolated_home(self.settings)) / "workspace"
        directory.mkdir(parents=True, exist_ok=True)
        return directory

    @property
    def command(self):
        return (
            self.command_override
            or selected_tool(self.settings.data_dir, "codex")
            or self.settings.codex_command
        )

    def record_model_rejection(self, error):
        model = unsupported_model(error)
        if not model:
            return
        message = codex_error_message(error)
        if model in self.model_rejections:
            return
        self.model_rejections[model] = message
        self.model_catalog = None
        for tid, selected in self.thread_models.items():
            if selected == model and tid in self.threads:
                self.threads[tid].put_nowait(
                    {
                        "method": "client/modelRejected",
                        "params": {"message": message},
                    }
                )

    @property
    def alive(self):
        return (
            self.initialized
            and self.process is not None
            and self.process.returncode is None
        )

    async def ensure_started(self):
        if self.maintenance and self.maintenance_owner is not asyncio.current_task():
            raise CodexError(diagnostic("codexUpdating"))
        async with self.lock:
            if self.alive:
                return
            await self.stop()
            self.stderr.clear()
            args = codex_command_args(self.command)
            signature = codex_command_signature(self.command)
            args += [
                "app-server",
                "--listen",
                "stdio://",
                "--disable",
                "remote_plugin",
            ]
            args += isolated_args(self.environment_mode)
            # 这是结构化设计服务；协作由项目内 LangGraph 编排。
            for feature in [
                "shell_tool",
                "unified_exec",
                "apps",
                "browser_use",
                "browser_use_external",
                "plugins",
                "multi_agent",
                "code_mode_host",
                "view_image",
                "skill_search",
            ]:
                args.extend(["--disable", feature])
            try:
                self.process = await asyncio.create_subprocess_exec(
                    *args,
                    stdin=asyncio.subprocess.PIPE,
                    stdout=asyncio.subprocess.PIPE,
                    stderr=asyncio.subprocess.PIPE,
                    limit=128 * 1024 * 1024,
                    env=self.environment(),
                    cwd=self.config_cwd(ROOT),
                    creationflags=subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0,
                )
                self.tasks = [
                    asyncio.create_task(self._read(self.process)),
                    asyncio.create_task(self._stderr(self.process)),
                ]
                await self.request(
                    "initialize",
                    {
                        "clientInfo": {
                            "name": "habitat-studio",
                            "title": "LayoutSculpt",
                            "version": "2.0.0",
                        },
                        "capabilities": {"experimentalApi": True},
                    },
                    30,
                )
                await self._send({"method": "initialized", "params": {}})
                self.initialized = True
                self.launch_signature = signature
            except asyncio.CancelledError:
                await self.stop()
                raise
            except Exception as exc:
                await self.stop()
                raise CodexError(
                    diagnostic("codexStart"), detail=getattr(exc, "detail", str(exc))
                ) from exc

    async def reconnect(self):
        if self.maintenance:
            raise CodexError(diagnostic("codexUpdating"))
        async with self.lock:
            if self.active_generations or self.threads or self.pending:
                raise CodexError(diagnostic("codexBusy"), code="busy")
            await self.stop()
        await self.ensure_started()

    async def stop(self):
        self.initialized = False
        self.cache_identity = None
        self.service_config = None
        self.auth_status = "unknown"
        self.launch_signature = None
        self.model_catalog = None
        self.model_rejections.clear()
        if self.process and self.process.returncode is None:
            # 关闭传输让 Codex 先清理自己启动的 MCP 子进程。
            self.process.stdin.close()
            try:
                await asyncio.wait_for(self.process.wait(), 8)
            except TimeoutError:
                if os.name == "nt":
                    killer = await asyncio.create_subprocess_exec(
                        "taskkill",
                        "/PID",
                        str(self.process.pid),
                        "/T",
                        "/F",
                        stdout=asyncio.subprocess.DEVNULL,
                        stderr=asyncio.subprocess.DEVNULL,
                        creationflags=subprocess.CREATE_NO_WINDOW,
                    )
                    await killer.wait()
                else:
                    self.process.kill()
                await self.process.wait()
        for task in self.tasks:
            task.cancel()
        if self.tasks:
            await asyncio.gather(*self.tasks, return_exceptions=True)
        self.tasks = []
        for future in self.pending.values():
            if not future.done():
                future.set_exception(CodexError("Codex connection closed", code="connection_lost"))
        self.pending.clear()
        for queue in self.threads.values():
            queue.put_nowait({"method": "client/disconnected"})
        self.threads.clear()
        self.thread_models.clear()

    async def _send(self, payload):
        if not self.process or self.process.returncode is not None:
            raise CodexError("Codex process not running", code="connection_lost")
        async with self.write_lock:
            self.process.stdin.write(
                (
                    json.dumps({"jsonrpc": "2.0", **payload}, ensure_ascii=False) + "\n"
                ).encode()
            )
            await self.process.stdin.drain()

    async def request(self, method, params, timeout=60):
        self.counter += 1
        rid = self.counter
        future = asyncio.get_running_loop().create_future()
        self.pending[rid] = future
        try:
            await self._send({"id": rid, "method": method, "params": params})
            return await asyncio.wait_for(future, timeout)
        finally:
            self.pending.pop(rid, None)

    async def _read(self, process):
        try:
            while line := await process.stdout.readline():
                try:
                    msg = json.loads(line)
                except (ValueError, UnicodeDecodeError):
                    continue
                if "id" in msg and ("result" in msg or "error" in msg):
                    future = self.pending.get(msg["id"])
                    if future and not future.done():
                        if "error" in msg:
                            self.record_model_rejection(msg["error"])
                            future.set_exception(
                                CodexError(
                                    codex_error_message(msg["error"]),
                                    detail=msg["error"],
                                )
                            )
                        else:
                            future.set_result(msg.get("result") or {})
                elif "id" in msg and "method" in msg:
                    # 图像分析无需命令执行，也不自动批准服务端额外权限请求。
                    method = msg["method"]
                    if method.endswith("/requestApproval"):
                        reply = {"decision": "decline"}
                    elif method == "item/tool/requestUserInput":
                        reply = {"answers": {}}
                    elif method == "mcpServer/elicitation/request":
                        reply = {"action": "cancel"}
                    else:
                        await self._send(
                            {
                                "id": msg["id"],
                                "error": {
                                    "code": -32601,
                                    "message": "This client does not support additional tool requests.",
                                },
                            }
                        )
                        continue
                    await self._send({"id": msg["id"], "result": reply})
                elif "method" in msg:
                    if msg["method"] == "account/login/completed":
                        params = msg.get("params", {})
                        self.login_completed = {"loginId": params.get("loginId"), "success": params.get("success") is True}
                    if msg["method"] == "account/updated" or (
                        msg["method"] == "account/login/completed" and self.login_completed["success"]
                    ):
                        self.model_rejections.clear()
                        self.model_catalog = None
                        self.cache_identity = None
                        self.auth_status = "unknown"
                    elif msg["method"] == "error":
                        self.record_model_rejection(
                            msg.get("params", {}).get("error", {})
                        )
                    queue = self.threads.get(msg.get("params", {}).get("threadId"))
                    if queue is not None:
                        queue.put_nowait(msg)
        except asyncio.CancelledError:
            return
        except Exception as exc:  # noqa: BLE001 - transport boundary must release pending requests
            self.stderr.append(str(exc))
        if self.process is process:
            self.initialized = False
            for future in self.pending.values():
                if not future.done():
                    future.set_exception(CodexError("Local Codex connection lost", code="connection_lost"))
            for queue in self.threads.values():
                queue.put_nowait({"method": "client/disconnected"})

    async def _stderr(self, process):
        while line := await process.stderr.readline():
            message = line.decode(errors="replace").strip()
            self.stderr.append(message)
            # Some CLI versions log a definite model rejection while retrying
            # the stream before they send a final turn/completed notification.
            self.record_model_rejection(message)

    async def list_models(self, refresh=False):
        async with self.model_lock:
            if (
                not refresh
                and self.model_catalog
                and time.monotonic() - self.model_catalog_at < 60
            ):
                return self.model_catalog
            await self.ensure_started()
            config = (
                await self.request(
                    "config/read", {"includeLayers": False, "cwd": str(self.config_cwd(ROOT))}
                )
            ).get("config", {})
            try:
                account = await self.request("account/read", {"refreshToken": False})
            except CodexError:
                # Older/custom app servers may not implement account/read.
                account = {}
            self.auth_status = (
                "configured"
                if account.get("account")
                else "not_required"
                if account.get("requiresOpenaiAuth") is False
                else "required"
                if account.get("requiresOpenaiAuth") is True
                else "unknown"
            )
            if self.auth_status == "required":
                raise CodexError(
                    diagnostic("codexLogin"), code="authentication"
                )
            chatgpt = (account.get("account") or {}).get("type") in {
                "chatgpt",
                "chatgptAuthTokens",
            } and account.get("requiresOpenaiAuth") is not False
            provider_id = config.get("model_provider") or "openai"
            provider = (config.get("model_providers") or {}).get(provider_id) or {}
            identity = account.get("account") or {}
            # The cache only receives a fingerprint, never account identity,
            # provider credentials, or the unfiltered local configuration.
            context = {
                "command": self.command,
                "provider": provider_id,
                "base_url": provider.get("base_url"),
                "wire_api": provider.get("wire_api"),
                "requires_auth": account.get("requiresOpenaiAuth"),
                "account": {
                    k: identity.get(k) for k in ("type", "email", "id", "planType")
                },
                "default_effort": config.get("model_reasoning_effort"),
            }
            context["cli_revision"] = codex_command_signature(self.command)
            models, seen, cursor = {}, set(), None
            while True:
                page = await self.request(
                    "model/list", {"limit": 100, "cursor": cursor}
                )
                for item in page.get("data", []):
                    if item.get("hidden"):
                        continue
                    model = item["model"]
                    models[model] = {
                        "id": model,
                        "name": item.get("displayName") or model,
                        "supports_image": "image"
                        in item.get("inputModalities", ["text", "image"]),
                        "default_effort": item.get("defaultReasoningEffort"),
                        "efforts": [
                            e["reasoningEffort"]
                            for e in item.get("supportedReasoningEfforts", [])
                        ],
                        "is_default": item.get("isDefault", False),
                        "source": "catalog",
                        "available": True,
                    }
                cursor = page.get("nextCursor")
                if not cursor:
                    break
                if cursor in seen:
                    raise CodexError(diagnostic("codexPagination"))
                seen.add(cursor)
            configured = self.settings.codex_model or config.get("model")
            # 自定义服务商的配置模型可能没有出现在官方目录中。
            if configured and configured not in models:
                models[configured] = {
                    "id": configured,
                    "name": configured,
                    "supports_image": None,
                    "default_effort": None,
                    "efforts": [],
                    "is_default": False,
                    "source": "local_config",
                    "available": not chatgpt,
                    "unavailable_reason": diagnostic("codexCatalog") if chatgpt else None,
                    "unavailable_reason_code": "codexCatalog" if chatgpt else None,
                }
            for model, message in self.model_rejections.items():
                if model in models:
                    models[model].update(
                        available=False,
                        unavailable_reason=message,
                        unavailable_reason_code=message.code,
                    )
            selectable = [
                m
                for m in models.values()
                if m["available"] and m["supports_image"] is not False
            ]
            default = next((m["id"] for m in selectable if m["id"] == configured), None)
            default = default or next(
                (m["id"] for m in selectable if m["is_default"]), None
            )
            default = default or next((m["id"] for m in selectable), None)
            self.model_catalog = {
                "items": list(models.values()),
                "default_model": default,
                "configured_model": configured,
                "notice": None,
            }
            if configured and default and configured != default:
                self.model_catalog.update(
                    notice_code="codexConfigured",
                    notice=diagnostic("codexConfigured", model=configured),
                )
            self.model_catalog_at = time.monotonic()
            self.cache_identity = hashlib.sha256(
                json.dumps(context, sort_keys=True).encode()
            ).hexdigest()
            return self.model_catalog

    async def generate(self, **kwargs):
        if self.maintenance:
            raise CodexError(diagnostic("codexEnvironment"))
        self.active_generations += 1
        try:
            return await self._generate(**kwargs)
        finally:
            self.active_generations -= 1

    async def _generate(
        self,
        *,
        workspace: Path,
        image: Path | None,
        reference_images: list[Path] | None = None,
        prompt: str,
        instructions: str,
        schema: dict,
        model: str | None = None,
        reasoning_effort: str | None = None,
        on_event: Callable | None = None,
    ):
        await self.ensure_started()
        if self.service_config is None:
            configuration = (
                await self.request(
                    "config/read", {"includeLayers": False, "cwd": str(self.config_cwd(workspace))}
                )
            ).get("config", {})
            self.service_config = {"web_search": "disabled"}
            for server in configuration.get("mcp_servers") or {}:
                self.service_config[f"mcp_servers.{server}.enabled"] = False
        response = await self.request(
            "thread/start",
            {
                "cwd": str(self.config_cwd(workspace)),
                "sandbox": "read-only",
                "approvalPolicy": "never",
                "ephemeral": True,
                "config": self.service_config,
                "baseInstructions": DESIGN_INSTRUCTIONS,
                "developerInstructions": instructions,
                **(
                    {"model": model or self.settings.codex_model}
                    if model or self.settings.codex_model
                    else {}
                ),
            },
            90,
        )
        tid = response["thread"]["id"]
        effective_model = response.get("model")
        if model and effective_model and effective_model != model:
            raise CodexError(
                f"Codex returned {effective_model} instead of the selected model {model}",
                code="model_unavailable",
            )
        queue = asyncio.Queue()
        self.threads[tid] = queue
        self.thread_models[tid] = effective_model or model
        turn_id = None
        starting = None
        try:
            if on_event:
                await on_event(
                    {
                        "type": "thread",
                        "thread_id": tid,
                        "model": effective_model or model,
                    }
                )
            async with timeout_scope(self.settings.codex_timeout):
                images = ([image] if image else []) + list(reference_images or [])
                params = {
                    "threadId": tid,
                    "input": [
                        {"type": "text", "text": prompt},
                        *[{"type": "localImage", "path": str(path)} for path in images],
                    ],
                    **({"effort": reasoning_effort} if reasoning_effort else {}),
                    "outputSchema": strict_output_schema(schema),
                }
                starting = asyncio.create_task(self.request("turn/start", params))
                started = await asyncio.shield(starting)
                turn_id = started["turn"]["id"]
                if on_event:
                    await on_event({"type": "analysis_started"})
                messages = {}
                last_id = None
                output_started = False
                last_error = None
                while True:
                    event = await queue.get()
                    method = event["method"]
                    params = event.get("params", {})
                    if method == "client/disconnected":
                        raise CodexError("Local Codex service exited unexpectedly", code="connection_lost")
                    if method == "client/modelRejected":
                        try:
                            await self.request(
                                "turn/interrupt",
                                {"threadId": tid, "turnId": turn_id},
                                5,
                            )
                        except (CodexError, TimeoutError, OSError) as exc:
                            self.stderr.append(
                                f"Turn interrupt failed: {type(exc).__name__}"
                            )
                        raise CodexError(params["message"], code="model_unavailable")
                    if params.get("turnId") and params["turnId"] != turn_id:
                        continue
                    if method == "error":
                        # 上游可能自己重试；保留诊断，等待 turn/completed 判定终态。
                        from .ai_failures import classify_ai_error

                        last_error = params.get("error") or {}
                        if on_event:
                            await on_event(
                                {
                                    "type": "service_error",
                                    "will_retry": bool(params.get("willRetry")),
                                    **classify_ai_error(last_error),
                                }
                            )
                    elif method == "item/agentMessage/delta":
                        if not output_started and on_event:
                            output_started = True
                            await on_event({"type": "output_started"})
                        item_id = params.get("itemId", "answer")
                        messages[item_id] = messages.get(item_id, "") + params.get(
                            "delta", ""
                        )
                        last_id = item_id
                    elif (
                        method == "item/completed"
                        and params.get("item", {}).get("type") == "agentMessage"
                    ):
                        item = params["item"]
                        last_id = item.get("id", "answer")
                        messages[last_id] = item.get("text", "")
                    elif method == "turn/completed":
                        turn = params["turn"]
                        if turn.get("id") and turn["id"] != turn_id:
                            continue
                        status = turn.get("status")
                        if status != "completed":
                            detail = (
                                turn.get("error")
                                or last_error
                                or f"Codex turn status: {status}"
                            )
                            raise CodexError(
                                codex_error_message(detail),
                                detail=detail,
                            )
                        text = messages.get(last_id, "").strip()
                        if not text:
                            raise CodexError("Codex returned no structured output", code="empty_response")
                        return text
        except (asyncio.CancelledError, TimeoutError):
            # The CLI can accept a turn before acknowledging its ID. Allow a
            # short grace period for that reply so we can interrupt the right turn.
            if starting is not None and turn_id is None:
                try:
                    started = await asyncio.wait_for(starting, 2)
                    turn_id = started["turn"]["id"]
                except (CodexError, TimeoutError, OSError, KeyError, TypeError) as exc:
                    self.stderr.append(f"Turn acknowledgement unavailable: {type(exc).__name__}")
            if turn_id:
                try:
                    await asyncio.wait_for(
                        self.request(
                            "turn/interrupt", {"threadId": tid, "turnId": turn_id}, 5
                        ),
                        6,
                    )
                except (CodexError, TimeoutError, OSError) as exc:
                    self.stderr.append(f"Turn interrupt failed: {type(exc).__name__}")
            raise
        finally:
            self.threads.pop(tid, None)
            self.thread_models.pop(tid, None)
