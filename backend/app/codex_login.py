"""Explicit browser login, scoped to the project's selected CLI process."""

import asyncio
from urllib.parse import urlsplit

from .codex import CodexClient, CodexError
from .codex_runtime import connection_message
from .public_errors import diagnostic


class CodexLogin:
    def __init__(self, local):
        self.local = local
        self.lock = asyncio.Lock()
        self.state = {"status": "idle"}
        self.task = None
        self.login_id = None
        self.owner = None

    def snapshot(self):
        return dict(self.state)

    async def start(self):
        async with self.lock:
            if self.task and not self.task.done():
                return self.snapshot()
            local = self.local
            if not isinstance(local, CodexClient):
                raise CodexError(diagnostic("loginUnsupported"))
            async with local.lock:
                if (
                    local.maintenance
                    or local.active_generations
                    or local.threads
                    or local.pending
                ):
                    raise CodexError(diagnostic("loginBusy"))
                local.maintenance = True
                self.owner = local.maintenance_owner = asyncio.current_task()
            self.login_id = None
            self.task = None
            try:
                await local.ensure_started()
                local.login_completed = None
                result = await local.request(
                    "account/login/start", {"type": "chatgpt"}, 30
                )
                self.login_id = result.get("loginId")
                address = result.get("authUrl", "")
                parsed = urlsplit(address)
                if (
                    result.get("type") != "chatgpt"
                    or not self.login_id
                    or parsed.scheme != "https"
                    or parsed.hostname
                    not in {"auth.openai.com", "auth0.openai.com", "chatgpt.com"}
                    or parsed.username
                    or parsed.password
                    or parsed.port not in {None, 443}
                ):
                    raise CodexError(
                        "No valid official sign-in URL returned by Codex CLI."
                    )
                self.state = {
                    "status": "waiting",
                    "url": address,
                    **connection_message("loginWaiting"),
                }
                self.task = asyncio.create_task(self.watch())
                return self.snapshot()
            except asyncio.CancelledError:
                self.state = {"status": "cancelled", **connection_message("loginCancelled")}
                raise
            except (CodexError, OSError, ValueError, TypeError, AttributeError):
                self.state = {"status": "failed", **connection_message("loginOpen")}
                raise CodexError(self.state["message"]) from None
            finally:
                if self.task is None:
                    try:
                        await self.cancel_remote()
                    finally:
                        self.release()

    async def cancel_remote(self):
        if self.login_id and self.local.alive:
            try:
                await self.local.request(
                    "account/login/cancel", {"loginId": self.login_id}, 5
                )
            except (CodexError, OSError, TimeoutError):
                pass

    def release(self):
        if (
            self.owner is not None
            and getattr(self.local, "maintenance_owner", None) is self.owner
        ):
            self.local.maintenance = False
            self.local.maintenance_owner = None
        self.login_id = None
        self.owner = None

    async def watch(self):
        try:
            async with asyncio.timeout(600):
                while self.local.alive:
                    result = self.local.login_completed
                    if result and result.get("loginId") == self.login_id:
                        success = result.get("success") is True
                        self.state = {
                            "status": "succeeded" if success else "failed",
                            **connection_message(
                                "loginComplete" if success else "loginFailed"
                            ),
                        }
                        return
                    await asyncio.sleep(0.5)
                self.state = {"status": "failed", **connection_message("loginLost")}
        except TimeoutError:
            self.state = {"status": "failed", **connection_message("loginTimeout")}
            await self.cancel_remote()
        except asyncio.CancelledError:
            await self.cancel_remote()
            raise
        finally:
            self.release()

    async def cancel(self):
        async with self.lock:
            if self.task and not self.task.done():
                self.task.cancel()
                await asyncio.gather(self.task, return_exceptions=True)
            # A task cancelled before its first step does not execute finally.
            await self.cancel_remote()
            self.release()
            self.state = {"status": "cancelled", **connection_message("loginCancelled")}
            return self.snapshot()

    async def close(self):
        await self.cancel()
