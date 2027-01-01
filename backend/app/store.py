"""SQLite 是任务、状态和 SSE 事件的事实来源，断线可以从事件 ID 续读。"""

import asyncio
import json
from datetime import UTC, datetime
from pathlib import Path
from typing import NamedTuple

import aiosqlite

from .data_schema import SCHEMA_VERSION, check_database
from .idempotency import creation_context
from .public_errors import (
    ApiError,
    diagnostic_language,
    public_diagnostic,
    public_message,
)
from .review_diagnostics import REVIEW_HINTS

# SQLite stores stable codes. Display labels are separate from workflow state.
_SHARED = Path(__file__).resolve().parents[2] / "shared"
_EVENTS = json.loads((_SHARED / "job-events.json").read_text(encoding="utf-8"))
_STAGES = json.loads((_SHARED / "job-stages.json").read_text(encoding="utf-8"))
_STATUSES = json.loads((_SHARED / "job-statuses.json").read_text(encoding="utf-8"))
JOB_STATUSES = frozenset(status for group in _STATUSES.values() for status in group)
TERMINAL = frozenset(_STATUSES["terminal"])


def stage_fields(value):
    code = value if value in _STAGES else None
    return {"stage": _STAGES[code][diagnostic_language.get()] if code else value, "stage_code": code}


def event_fields(code, *, count=None, hint=None):
    """Persist typed parameters only. The timeline renders in the viewer's language."""
    if not isinstance(code, str) or code not in _EVENTS:
        raise ValueError("Unknown job message code")
    template = _EVENTS[code]["en"]
    params = {}
    if ("{{hint}}" in template) != (hint is not None):
        raise ValueError("Incorrect review reason for job message")
    if hint is not None:
        if not isinstance(hint, str) or hint not in REVIEW_HINTS:
            raise ValueError("Unknown review reason")
        params["hint"] = hint
        template = REVIEW_HINTS[hint]["en"]
    if ("{{count}}" in template) != (count is not None):
        raise ValueError("Incorrect job message count")
    if count is not None:
        if type(count) is not int or count < 0:
            raise ValueError("Invalid job message count")
        params["count"] = count
    return {"code": f"events.{code}", "params": params}


def message_fields(code, count=None):
    """Reports and AI inputs also need a readable string outside the UI."""
    fields = event_fields(code, count=count)
    template = _EVENTS[code][diagnostic_language.get()]
    if count is not None:
        template = template.replace("{{count}}", str(count))
    return {**fields, "message": template}


def event_message(message, failure=None):
    if failure and failure.get("error_code"):
        return {"code": "errors." + failure["error_code"], "params": failure.get("error_params", {})}
    cause = public_diagnostic(message)
    if cause:
        return {"code": f"errors.{cause.code}", "params": cause.fields()["error_params"]}
    return {"message": message} if message else {}


class EventPage(NamedTuple):
    items: list[dict]
    job: dict | None
    finished: bool
    more: bool


def now():
    return datetime.now(UTC).isoformat()


class Store:
    def __init__(self, path: Path):
        self.path = path

    async def connect(self):
        db = await aiosqlite.connect(self.path, timeout=30)
        db.row_factory = aiosqlite.Row
        await db.execute("PRAGMA foreign_keys=ON")
        return db

    async def initialize(self):
        self.path.parent.mkdir(parents=True, exist_ok=True)
        await asyncio.to_thread(check_database, self.path)
        db = await self.connect()
        try:
            await db.executescript(f"""
                PRAGMA journal_mode=WAL;
                PRAGMA user_version={SCHEMA_VERSION};
                CREATE TABLE IF NOT EXISTS jobs (
                    id TEXT PRIMARY KEY, name TEXT NOT NULL, options TEXT NOT NULL,
                    status TEXT NOT NULL, stage TEXT NOT NULL, progress INTEGER NOT NULL,
                    result TEXT, error TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
                );
                CREATE TABLE IF NOT EXISTS events (
                    id INTEGER PRIMARY KEY AUTOINCREMENT, job_id TEXT NOT NULL REFERENCES jobs(id),
                    payload TEXT NOT NULL, created_at TEXT NOT NULL
                );
                CREATE INDEX IF NOT EXISTS events_job_id ON events(job_id,id);
                CREATE INDEX IF NOT EXISTS jobs_updated_id ON jobs(updated_at,id);
                CREATE INDEX IF NOT EXISTS jobs_created_id ON jobs(created_at,id);
                CREATE TABLE IF NOT EXISTS creation_requests (
                    key TEXT PRIMARY KEY, route TEXT NOT NULL, fingerprint TEXT NOT NULL,
                    status INTEGER NOT NULL, body BLOB NOT NULL
                );
                CREATE TABLE IF NOT EXISTS creation_jobs (
                    key TEXT PRIMARY KEY, route TEXT NOT NULL, fingerprint TEXT NOT NULL,
                    job_id TEXT NOT NULL REFERENCES jobs(id)
                );
            """)
            await db.commit()
        finally:
            await db.close()

    @staticmethod
    def decode(row):
        if row is None:
            return None
        value = dict(row)
        value.update(stage_fields(value["stage"]))
        for key in ["options", "result"]:
            if value[key]:
                value[key] = json.loads(value[key])
        return value

    async def create(
        self, job_id, name, options, message=None, *, message_code=None
    ):
        if message is not None and message_code is not None:
            raise ValueError("Job message and message code are mutually exclusive")
        event = {
            "job_id": job_id, "status": "queued", "stage_code": "queued",
            "progress": 0, "agent": None, "result": None, "error": None,
            **(event_message(message) if message else event_fields(message_code if message_code is not None else "uploaded")),
        }
        db = await self.connect()
        try:
            await db.execute("BEGIN IMMEDIATE")
            cursor = await db.execute("SELECT COUNT(*) FROM jobs WHERE status IN ('queued','running')")
            if (await cursor.fetchone())[0] >= 64:
                raise ApiError(429, "busy")
            await db.execute(
                "INSERT INTO jobs(id,name,options,status,stage,progress,result,error,created_at,updated_at) "
                "VALUES(?,?,?,?,?,?,?,?,?,?)",
                (
                    job_id,
                    name,
                    json.dumps(options, ensure_ascii=False),
                    "queued",
                    "queued",
                    0,
                    None,
                    None,
                    now(),
                    now(),
                ),
            )
            context = creation_context.get()
            if context and context["store"] == str(self.path):
                await db.execute(
                    "INSERT INTO creation_jobs VALUES(?,?,?,?)",
                    (context["key"], context["route"], context["fingerprint"], job_id),
                )
            await db.execute(
                "INSERT INTO events(job_id,payload,created_at) VALUES(?,?,?)",
                (job_id, json.dumps(event, ensure_ascii=False), now()),
            )
            await db.commit()
        finally:
            await db.close()

    async def get(self, job_id):
        db = await self.connect()
        try:
            async with db.execute("SELECT * FROM jobs WHERE id=?", (job_id,)) as cursor:
                return self.decode(await cursor.fetchone())
        finally:
            await db.close()

    async def list(self, limit=None):
        db = await self.connect()
        try:
            query = "SELECT * FROM jobs ORDER BY created_at DESC"
            params = ()
            if limit is not None:
                query += " LIMIT ?"
                params = (limit,)
            async with db.execute(query, params) as cursor:
                return [self.decode(r) for r in await cursor.fetchall()]
        finally:
            await db.close()

    async def update(
        self,
        job_id,
        *,
        status=None,
        stage_code=None,
        progress=None,
        result=None,
        error=None,
        message=None,
        message_code=None,
        params=None,
        agent=None,
        agent_code=None,
        layoutlens=None,
        expected_status=None,
    ):
        if message is not None and message_code is not None:
            raise ValueError("Job message and message code are mutually exclusive")
        if message_code is not None or params is not None:
            fields = event_fields(message_code, **(params or {}))
        elif status == "failed" and result:
            fields = event_message(message, result.get("failure"))
        else:
            fields = event_message(message)
        if agent_code is not None and agent_code not in _EVENTS:
            raise ValueError("Unknown agent code")
        if status is not None and status not in JOB_STATUSES:
            raise ValueError("Unknown job status")
        if stage_code is not None and stage_code not in _STAGES:
            raise ValueError("Unknown job stage code")
        db = await self.connect()
        try:
            await db.execute("BEGIN IMMEDIATE")
            async with db.execute(
                "SELECT status,stage,progress,result,error FROM jobs WHERE id=?", (job_id,)
            ) as cursor:
                row = await cursor.fetchone()
            if not row or row["status"] in TERMINAL or (expected_status and row["status"] != expected_status):
                await db.rollback()
                return False
            job = dict(row)
            for key, value in [
                ("status", status),
                ("stage", stage_code),
                ("progress", progress),
                ("error", error),
            ]:
                if value is not None:
                    job[key] = value
            if result is not None:
                job["result"] = json.dumps(result, ensure_ascii=False) if result else None
            job["updated_at"] = now()
            await db.execute(
                "UPDATE jobs SET status=?,stage=?,progress=?,result=?,error=?,updated_at=? WHERE id=?",
                (
                    job["status"],
                    job["stage"],
                    job["progress"],
                    job["result"],
                    job["error"],
                    job["updated_at"],
                    job_id,
                ),
            )
            event = {
                "job_id": job_id,
                "status": job["status"],
                "stage_code": job["stage"],
                "progress": job["progress"],
                **fields,
                "result": result,
                "error": job["error"],
            }
            if agent_code is not None:
                event["agent_code"] = agent_code
            elif agent:
                event["agent"] = agent
            if layoutlens is not None:
                event["layoutlens"] = layoutlens
            if result is None and job["result"]:
                # Every result change writes a snapshot in this transaction.
                # Progress-only events point directly to it, never to a chain.
                async with db.execute(
                    "SELECT COALESCE(json_extract(payload,'$.result_ref'),id) "
                    "FROM events WHERE job_id=? ORDER BY id DESC LIMIT 1", (job_id,)
                ) as cursor:
                    previous = await cursor.fetchone()
                if previous:
                    event["result_ref"] = previous[0]
                else:
                    event["result"] = json.loads(job["result"])
            await db.execute(
                "INSERT INTO events(job_id,payload,created_at) VALUES(?,?,?)",
                (job_id, json.dumps(event, ensure_ascii=False), now()),
            )
            await db.commit()
            return True
        finally:
            await db.close()

    async def event_page(self, job_id, after=0, *, recent=False, compact=False) -> EventPage:
        """Read the cursor and task in one snapshot so the last event cannot be lost."""
        db = await self.connect()
        try:
            await db.execute("BEGIN")
            # The activity panel needs only the messages. Large layouts belong
            # in the current job snapshot, not in every intermediate event.
            if compact:
                payload = "json_remove(e.payload, '$.result', '$.result_ref') AS payload"
            else:
                payload = """e.payload, (
                    SELECT json_extract(snapshot.payload, '$.result')
                    FROM events AS snapshot
                    WHERE snapshot.id=json_extract(e.payload, '$.result_ref')
                      AND snapshot.job_id=e.job_id
                ) AS saved_result"""
            direction = "DESC" if recent else "ASC"
            async with db.execute(
                f"SELECT e.id, e.created_at, {payload} FROM events AS e "
                f"WHERE e.job_id=? AND e.id>? ORDER BY e.id {direction} LIMIT 101",
                (job_id, after),
            ) as cursor:
                rows = await cursor.fetchall()
            more = len(rows) > 100
            rows = rows[:100]
            if recent:
                rows.reverse()
            async with db.execute("SELECT status FROM jobs WHERE id=?", (job_id,)) as cursor:
                status = await cursor.fetchone()
            if status is None:
                raise ApiError(404, "notFound")
            finished = status["status"] in TERMINAL and not more
            job = None
            if compact and not recent and not more and (rows or finished):
                async with db.execute("SELECT * FROM jobs WHERE id=?", (job_id,)) as cursor:
                    job = self.decode(await cursor.fetchone())
        finally:
            await db.close()

        items = []
        for row in rows:
            item = json.loads(row["payload"])
            if item.pop("result_ref", None) is not None:
                item["result"] = json.loads(row["saved_result"]) if row["saved_result"] else None
            if item.get("error"):
                item["error"] = public_message(item["error"])
                if "message" in item:
                    item["message"] = public_message(item["message"])
            items.append({"id": row["id"], **item, "created_at": row["created_at"]})
        return EventPage(items, job, finished, more)

    async def events(self, job_id, after=0, *, recent=False):
        page = await self.event_page(job_id, after, recent=recent, compact=recent)
        return page.items

    async def continue_job(self, job_id, revision):
        """只重开用户看到的失败版本；旧请求不能意外重开下一次失败。"""
        db = await self.connect()
        try:
            await db.execute("BEGIN IMMEDIATE")
            cursor = await db.execute("SELECT * FROM jobs WHERE id=?", (job_id,))
            job = self.decode(await cursor.fetchone())
            if not job or job["status"] not in {"failed", "cancelled"} or job["updated_at"] != revision:
                await db.rollback()
                return False
            cursor = await db.execute("SELECT COUNT(*) FROM jobs WHERE status IN ('queued','running')")
            if (await cursor.fetchone())[0] >= 64:
                raise ApiError(429, "queueBusy")
            result = dict(job.get("result") or {})
            result.pop("failure", None)
            stage = "resume_pending"
            stamp = now()
            await db.execute(
                "UPDATE jobs SET status='queued',stage=?,error=NULL,result=?,updated_at=? WHERE id=?",
                (stage, json.dumps(result, ensure_ascii=False) if result else None, stamp, job_id),
            )
            await db.execute(
                "INSERT INTO events(job_id,payload,created_at) VALUES(?,?,?)",
                (job_id, json.dumps({
                    "job_id": job_id, "status": "queued", "stage_code": stage,
                    "progress": job["progress"], "result": result or None,
                    "error": None, "agent": None,
                    **event_fields("resume"),
                }, ensure_ascii=False), stamp),
            )
            await db.commit()
            return True
        finally:
            await db.close()

    async def open_recognition_review(self, job_id, revision, result):
        db = await self.connect()
        try:
            await db.execute("BEGIN IMMEDIATE")
            stamp = now()
            stage = "review_recognition"
            cursor = await db.execute(
                "UPDATE jobs SET status='awaiting_review',stage=?,progress=12,error=NULL,result=?,updated_at=? WHERE id=? AND status='failed' AND updated_at=?",
                (stage, json.dumps(result, ensure_ascii=False), stamp, job_id, revision),
            )
            if not cursor.rowcount:
                await db.rollback()
                return False
            await db.execute("INSERT INTO events(job_id,payload,created_at) VALUES(?,?,?)", (
                job_id, json.dumps({"job_id": job_id, "status": "awaiting_review", "stage_code": stage,
                    "progress": 12, "result": result, "error": None, "agent": None,
                    **event_message(result["recognition_review"]["message"])}, ensure_ascii=False), stamp))
            await db.commit()
            return True
        finally:
            await db.close()

    async def recover(self):
        """Requeue interrupted work; the runner verifies and resumes checkpoints."""
        db = await self.connect()
        try:
            async with db.execute(
                "SELECT id FROM jobs WHERE status IN ('queued','running')"
            ) as cursor:
                ids = [r["id"] for r in await cursor.fetchall()]
        finally:
            await db.close()
        for job_id in ids:
            await self.update(
                job_id,
                status="queued",
                stage_code="recovered",
                message_code="restored",
            )
        return ids
