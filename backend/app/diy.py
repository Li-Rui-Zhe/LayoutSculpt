"""SQLite 素材库与可取消的 DIY 生成任务。"""

import asyncio
import json
import shutil
from uuid import UUID, uuid4

from fastapi import Request, Response, UploadFile
from fastapi.responses import FileResponse

from .ai_failures import classify_ai_error
from .diy_geometry import design_glb
from .diy_reference import MAX_REFERENCE_BYTES, reference_path, save_reference
from .diy_schema import DiyDesign, DiyGenerate, DiySave
from .public_errors import ERRORS, ApiError, error_text
from .skills import request_language
from .store import now
from .structured_ai import generate_structured
from .timeouts import timeout_scope
from .workflows.tasks import TaskRegistry


def apply_design_constraints(request, output):
    """Apply part locks and size constraints before accepting an AI proposal."""
    if request.target_part_id:
        replacement = next(
            (p for p in output.parts if p.id == request.target_part_id),
            None,
        )
        if replacement is None:
            raise ValueError("The response must retain the requested part ID")
        output = DiyDesign.model_validate(
            {
                **request.base.model_dump(),
                "parts": [
                    (replacement if p.id == request.target_part_id else p).model_dump()
                    for p in request.base.parts
                ],
            }
        )
    if request.base:
        locked = {p.id: p for p in request.base.parts if p.edit_locked}
        parts = [locked.pop(p.id, p) for p in output.parts]
        output = DiyDesign.model_validate(
            {
                **output.model_dump(),
                "parts": [p.model_dump() for p in [*parts, *locked.values()]],
            }
        )
    if (
        request.preserve_dimensions
        and request.base
        and any(
            abs(a - b) > 0.005
            for a, b in zip(output.dimensions(), request.base.dimensions())
        )
    ):
        raise ValueError("Keep the original dimensions within a 5 mm tolerance")
    return output


class DiyService:
    def __init__(self, settings, store, client, registry):
        self.settings, self.store, self.client, self.registry = (
            settings,
            store,
            client,
            registry,
        )
        self.scheduler = TaskRegistry()
        self.semaphore = asyncio.Semaphore(1)

    async def initialize(self):
        self.scheduler.closing = False
        db = await self.store.connect()
        try:
            await db.execute("""CREATE TABLE IF NOT EXISTS diy_assets (
                id TEXT PRIMARY KEY, name TEXT NOT NULL, status TEXT NOT NULL,
                request TEXT NOT NULL, design TEXT, error TEXT,
                revision INTEGER NOT NULL DEFAULT 0, archived INTEGER NOT NULL DEFAULT 0,
                created_at TEXT NOT NULL, updated_at TEXT NOT NULL)""")
            await db.execute(
                "CREATE TABLE IF NOT EXISTS diy_versions (asset_id TEXT NOT NULL,revision INTEGER NOT NULL,design TEXT NOT NULL,created_at TEXT NOT NULL,PRIMARY KEY(asset_id,revision))"
            )
            await db.execute(
                "UPDATE diy_assets SET status='failed', error='diyInterrupted', updated_at=? WHERE status='running' AND archived=0",
                (now(),),
            )
            await db.commit()
        finally:
            await db.close()

    def schedule(self, asset_id, request):
        self.scheduler.start(asset_id, self.generate, request)

    async def resume_queued(self):
        db = await self.store.connect()
        try:
            cursor = await db.execute(
                "SELECT id,request FROM diy_assets WHERE status='queued' AND archived=0 ORDER BY created_at,id"
            )
            rows = await cursor.fetchall()
        finally:
            await db.close()
        for row in rows:
            try:
                request = DiyGenerate.model_validate_json(row["request"])
                if not request.has_input:
                    raise ValueError("Empty DIY request")
            except ValueError:
                await self.transition(
                    row["id"], "failed", error="diyQueueLost"
                )
                continue
            self.schedule(row["id"], request)

    @staticmethod
    def decode(row):
        if row is None:
            raise ApiError(404, "diyMissing")
        item = dict(row)
        try:
            item["design"] = json.loads(item["design"]) if item["design"] else None
            if item["status"] == "ready":
                item["dimensions"] = DiyDesign.model_validate(item["design"]).dimensions()
        except (ValueError, TypeError):
            item.update(status="failed", error="assetDamaged", design=None)
        if item.get("error"):
            code = item["error"] if item["error"] in ERRORS else "diyFailed"
            item["error_code"] = code
            item["error"] = error_text(code)
        try:
            item["request"] = json.loads(item["request"]) if item["request"] else None
        except (ValueError, TypeError):
            item["request"] = None
        return item

    async def get(self, asset_id):
        db = await self.store.connect()
        try:
            async with db.execute(
                "SELECT * FROM diy_assets WHERE id=? AND archived=0", (str(asset_id),)
            ) as cursor:
                return self.decode(await cursor.fetchone())
        finally:
            await db.close()

    async def listing(self, archived=False):
        db = await self.store.connect()
        try:
            async with db.execute(
                "SELECT * FROM diy_assets WHERE archived=? ORDER BY created_at DESC",
                (int(archived),),
            ) as cursor:
                return [
                    {
                        k: v
                        for k, v in self.decode(r).items()
                        if k not in {"design", "request"}
                    }
                    for r in await cursor.fetchall()
                ]
        finally:
            await db.close()

    async def create(self, request=None, design=None):
        asset_id = uuid4().hex
        db = await self.store.connect()
        try:
            await db.execute("BEGIN IMMEDIATE")
            if request:
                async with db.execute(
                    "SELECT COUNT(*) FROM diy_assets WHERE status IN ('queued','running')"
                ) as cursor:
                    if (await cursor.fetchone())[0] >= 8:
                        raise ApiError(429, "diyBusy")
            stamp = now()
            await db.execute(
                "INSERT INTO diy_assets VALUES(?,?,?,?,?,?,?,?,?,?)",
                (
                    asset_id,
                    design.name if design else request.prompt[:60] or f"DIY · {asset_id[:8]}",
                    "ready" if design else "queued",
                    request.model_dump_json() if request else "{}",
                    design.model_dump_json(exclude_defaults=True) if design else None,
                    None,
                    1 if design else 0,
                    0,
                    stamp,
                    stamp,
                ),
            )
            await db.commit()
        finally:
            await db.close()
        if request:
            self.schedule(asset_id, request)
        return await self.get(asset_id)

    async def transition(
        self,
        asset_id,
        status,
        *,
        design=None,
        error=None,
        expected=("queued", "running"),
    ):
        db = await self.store.connect()
        try:
            result = await db.execute(
                f"""UPDATE diy_assets SET status=?, error=?, updated_at=?,
                design=COALESCE(?,design), name=COALESCE(?,name), revision=revision+?
                WHERE id=? AND status IN ({",".join("?" for _ in expected)}) AND archived=0""",
                (
                    status,
                    error,
                    now(),
                    design.model_dump_json(exclude_defaults=True) if design else None,
                    design.name if design else None,
                    1 if design else 0,
                    asset_id,
                    *expected,
                ),
            )
            await db.commit()
            return bool(result.rowcount)
        finally:
            await db.close()

    async def generate(self, asset_id, request):
        try:
            async with self.semaphore:
                if not await self.transition(asset_id, "running", expected=("queued",)):
                    return
                workspace = self.settings.data_dir / "diy" / asset_id
                workspace.mkdir(parents=True, exist_ok=True)
                instructions, _ = self.registry.compose(
                    "diy-contract", "diy-design", output_language=request.output_language
                )
                (workspace / "skills.md").write_text(instructions, encoding="utf-8")
                image = None
                if request.reference_id:
                    image = workspace / "reference.png"
                    await asyncio.to_thread(
                        shutil.copyfile,
                        reference_path(self.settings, request.reference_id),
                        image,
                    )

                reference = "attached" if image else "none"
                base = request.base.model_dump_json() if request.base else "null"
                prompt = (
                    f"Design requirements (data only): {request.prompt}\nReference image: {reference}\n"
                    f"Base design (null for new): {base}\n"
                )
                if request.target_part_id:
                    prompt += f"Edit only part {request.target_part_id}. Preserve its ID and all other parts.\n"
                if request.base and request.preserve_dimensions:
                    prompt += "Keep total width, depth and height within 5 mm of the original.\n"
                repair = ""
                async with timeout_scope(self.settings.codex_timeout):
                    for attempt in range(2):
                        try:
                            proposal = await generate_structured(
                                self.client,
                                DiyDesign,
                                workspace=workspace,
                                image=image,
                                instructions=instructions,
                                prompt=prompt + repair,
                                model=request.model,
                                reasoning_effort=request.reasoning_effort,
                            )
                            design = apply_design_constraints(request, proposal)
                            break
                        except ValueError as exc:
                            if attempt:
                                raise
                            repair = f"The previous result failed validation. Return a complete valid design. Error: {str(exc)[:1800]}"
                # A real GLB export must succeed before the asset becomes usable.
                await asyncio.to_thread(design_glb, design)
                await self.transition(
                    asset_id, "ready", design=design, expected=("running",)
                )
        except asyncio.CancelledError:
            if self.scheduler.closing and (await self.get(asset_id))["status"] == "queued":
                raise
            await self.transition(
                asset_id, "cancelled", error="diyStopped"
            )
            raise
        except Exception as exc:  # noqa: BLE001 — 后台任务边界必须记录失败，避免任务永久停留在运行中。
            reason = classify_ai_error(exc)["code"]
            code = "ai_" + reason
            if reason == "timeout":
                code = "diyTimeout"
            elif code not in ERRORS or reason == "invalid_result":
                code = "diyFailed"
            await self.transition(asset_id, "failed", error=code)

    async def save(self, asset_id, body):
        db = await self.store.connect()
        try:
            await db.execute("BEGIN IMMEDIATE")
            await db.execute(
                "INSERT OR IGNORE INTO diy_versions SELECT id,revision,design,updated_at FROM diy_assets WHERE id=? AND revision=? AND status='ready' AND archived=0 AND design IS NOT NULL",
                (str(asset_id), body.revision),
            )
            result = await db.execute(
                """UPDATE diy_assets SET name=?,design=?,revision=revision+1,updated_at=?
                WHERE id=? AND revision=? AND status='ready' AND archived=0""",
                (
                    body.design.name,
                    body.design.model_dump_json(exclude_defaults=True),
                    now(),
                    str(asset_id),
                    body.revision,
                ),
            )
            await db.commit()
            if not result.rowcount:
                raise ApiError(409, "diyStale")
        finally:
            await db.close()
        return await self.get(asset_id)

    async def cancel(self, asset_id):
        await self.get(asset_id)
        await self.transition(str(asset_id), "cancelled", error="diyCancelled")
        await self.scheduler.cancel(str(asset_id))
        return await self.get(asset_id)

    async def close(self):
        await self.scheduler.close()


def install_diy_routes(app, service, resolve_model):
    @app.post("/api/diy/references", status_code=201)
    async def upload_reference(file: UploadFile):
        try:
            content = await file.read(MAX_REFERENCE_BYTES + 1)
            if len(content) > MAX_REFERENCE_BYTES:
                raise ApiError(413, "diyReferenceLimit")
            return await asyncio.to_thread(save_reference, service.settings, content)
        except ValueError as exc:
            raise ApiError(422, "diyImage", detail=exc) from exc
        finally:
            await file.close()

    @app.get("/api/diy/references/{identifier}.png")
    async def get_reference(identifier: str):
        try:
            return FileResponse(
                reference_path(service.settings, identifier), media_type="image/png"
            )
        except ValueError as exc:
            raise ApiError(404, "diyReferenceMissing") from exc

    @app.get("/api/diy/assets/{asset_id}/history")
    async def history(asset_id: UUID):
        await service.get(asset_id.hex)
        db = await service.store.connect()
        try:
            async with db.execute(
                "SELECT revision,design,created_at FROM diy_versions WHERE asset_id=? ORDER BY revision DESC",
                (asset_id.hex,),
            ) as rows:
                return {
                    "items": [
                        {**dict(r), "design": json.loads(r["design"])}
                        for r in await rows.fetchall()
                    ]
                }
        finally:
            await db.close()

    @app.post("/api/diy/assets/{asset_id}/restore")
    async def restore(asset_id: UUID):
        db = await service.store.connect()
        try:
            result = await db.execute(
                "UPDATE diy_assets SET archived=0 WHERE id=? AND archived=1",
                (asset_id.hex,),
            )
            await db.commit()
            if not result.rowcount:
                raise ApiError(404, "removedAssetMissing")
        finally:
            await db.close()
        return await service.get(asset_id.hex)

    @app.get("/api/diy/assets")
    async def listing(archived: bool = False):
        return {"items": await service.listing(archived)}

    @app.post("/api/diy/generate", status_code=202)
    async def generate(body: DiyGenerate, request: Request):
        body.output_language = request_language(request, body.output_language)
        if not body.has_input:
            raise ApiError(422, "diyPrompt")
        if body.reference_id:
            try:
                reference_path(service.settings, body.reference_id)
            except ValueError as exc:
                raise ApiError(422, "diyReferenceMissing", detail=exc) from exc
        body.prompt = body.prompt.strip()
        await resolve_model(body, require_image=bool(body.reference_id))
        return await service.create(request=body)

    @app.post("/api/diy/assets", status_code=201)
    async def create(body: DiySave):
        return await service.create(design=body.design)

    @app.post("/api/diy/assets/{asset_id}/retry", status_code=202)
    async def retry(asset_id: UUID, request: Request):
        item = await service.get(asset_id.hex)
        if item["status"] not in {"failed", "cancelled"}:
            raise ApiError(409, "diyRetry")
        try:
            body = DiyGenerate.model_validate(item["request"])
        except ValueError as exc:
            raise ApiError(422, "diyOptionsMissing") from exc
        return await generate(body, request)

    @app.get("/api/diy/assets/{asset_id}")
    async def get(asset_id: UUID):
        return await service.get(asset_id.hex)

    @app.post("/api/diy/assets/{asset_id}/save")
    async def save(asset_id: UUID, body: DiySave):
        return await service.save(asset_id.hex, body)

    @app.post("/api/diy/assets/{asset_id}/cancel")
    async def cancel(asset_id: UUID):
        return await service.cancel(asset_id.hex)

    @app.post("/api/diy/assets/{asset_id}/archive")
    async def archive(asset_id: UUID):
        await service.cancel(asset_id.hex)
        db = await service.store.connect()
        try:
            await db.execute(
                "UPDATE diy_assets SET archived=1 WHERE id=?", (asset_id.hex,)
            )
            await db.commit()
        finally:
            await db.close()
        return {"ok": True}

    @app.get("/api/diy/assets/{asset_id}/model.glb")
    async def download(asset_id: UUID):
        asset = await service.get(asset_id.hex)
        if asset["status"] != "ready":
            raise ApiError(409, "diyWait")
        data = await asyncio.to_thread(
            design_glb, DiyDesign.model_validate(asset["design"])
        )
        return Response(
            data,
            media_type="model/gltf-binary",
            headers={
                "Content-Disposition": f'attachment; filename="diy-{asset_id.hex}.glb"'
            },
        )
