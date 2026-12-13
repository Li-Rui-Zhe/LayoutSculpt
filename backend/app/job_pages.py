"""最近任务与按需历史页，附带父版本保证项目关联。"""

import json

from fastapi import HTTPException


PARENT_FIELDS = (
    "edited_of",
    "refine_of",
    "restructure_of",
    "reidentify_of",
    "recovered_structure_of",
    "rebuild_of",
)


def read_origin(folder):
    """无关联的原始任务返回空字典，损坏的关联记录返回 None。"""
    path = folder / "rebuild-seed.json"
    try:
        seed = json.loads(path.read_text(encoding="utf-8"))
    except FileNotFoundError:
        return {}
    except (OSError, ValueError):
        return None
    if not isinstance(seed, dict):
        return None
    if any(
        seed.get(key) is not None and not isinstance(seed[key], str)
        for key in PARENT_FIELDS
    ):
        return None
    return seed


def parent_id(origin):
    return next((origin[key] for key in PARENT_FIELDS if origin.get(key)), None)


def install_job_pages(app, store, public):
    @app.get("/api/jobs/page")
    async def page(before: str = ""):
        parts = before.split("|", 1) if before else None
        if before and (len(before) > 100 or len(parts) != 2):
            raise HTTPException(422, "历史任务游标无效")
        db = await store.connect()
        try:
            await db.execute("BEGIN")
            latest = await (
                await db.execute(
                    "SELECT updated_at,id FROM jobs ORDER BY updated_at DESC,id DESC LIMIT 1"
                )
            ).fetchone()
            cursor = f"{latest[0]}|{latest[1]}" if latest else ""
            query = "SELECT * FROM jobs"
            values = ()
            if parts:
                query += " WHERE (created_at,id)<(?,?)"
                values = tuple(parts)
            rows = await (
                await db.execute(
                    query + " ORDER BY created_at DESC,id DESC LIMIT 41", values
                )
            ).fetchall()
            more = len(rows) > 40
            rows = rows[:40]
            next_before = f"{rows[-1]['created_at']}|{rows[-1]['id']}" if more else None
            items = {r["id"]: public(store.decode(r)) for r in rows}
            if not before:
                active = await (
                    await db.execute(
                        "SELECT * FROM jobs WHERE status IN ('queued','running','awaiting_review')"
                    )
                ).fetchall()
                items.update({r["id"]: public(store.decode(r)) for r in active})
            pending = list(items.values())
            while pending:
                item = pending.pop()
                parent = parent_id(item)
                if parent and parent not in items:
                    row = await (
                        await db.execute("SELECT * FROM jobs WHERE id=?", (parent,))
                    ).fetchone()
                    if row:
                        ancestor = public(store.decode(row))
                        items[parent] = ancestor
                        pending.append(ancestor)
            return {
                "items": list(items.values()),
                "before": next_before,
                "cursor": cursor,
            }
        finally:
            await db.close()
