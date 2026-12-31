"""素材软归档与磁盘统计；归档不删除被方案引用的文件。"""

import asyncio
import json
import re
import time

from pydantic import BaseModel, ConfigDict, Field

from ..project_labels import project_label
from ..public_errors import ApiError
from ..texture_assets import available_textures


class AssetChange(BaseModel):
    model_config = ConfigDict(extra="forbid")
    id: str = Field(max_length=100)
    name: str | None = Field(default=None, min_length=1, max_length=60)
    archived: bool | None = None


def install_asset_management_routes(app, library):
    root = library.settings.data_dir.resolve()
    lock = asyncio.Lock()

    def inventory():
        models = [
            entry["item"]
            for entry in library.files().values()
            if entry["item"]["source"] == "imported"
        ]
        textures = [
            item
            for archived in [False, True]
            for item in available_textures(library.settings, archived)["items"]
        ]
        return [
            {
                "id": i["id"],
                "name": i["name"],
                "archived": bool(i.get("archived")),
                "kind": "imports",
                "kind_code": "imports",
            }
            for i in models
        ] + [
            {
                "id": i["id"],
                "name": i["name"],
                "archived": bool(i.get("archived")),
                "kind": "textures",
                "kind_code": "textures",
            }
            for i in textures
        ]

    def usage():
        groups = []
        for folder in ("jobs", "imports", "materials", "material_sources", "library", "ai-cache"):
            code = folder.replace("-", "_")
            size, count, stale = 0, 0, 0
            for path in (root / folder).rglob("*"):
                try:
                    if (
                        path.is_file()
                        and not path.is_symlink()
                        and path.resolve().is_relative_to(root / folder)
                    ):
                        stat = path.stat()
                        size += stat.st_size
                        count += 1
                        if (
                            folder == "ai-cache"
                            and path.suffix == ".json"
                            and stat.st_mtime < time.time() - 30 * 86400
                        ):
                            stale += stat.st_size
                except OSError:
                    continue
            groups.append(
                {
                    "code": code,
                    "name": project_label(code),
                    "bytes": size,
                    "files": count,
                    "cleanable_bytes": stale,
                }
            )
        return groups

    @app.get("/api/library/manage")
    async def listing():
        items, groups = await asyncio.gather(
            asyncio.to_thread(inventory), asyncio.to_thread(usage)
        )
        return {"items": items, "usage": groups}

    @app.post("/api/library/manage")
    async def change(body: AssetChange):
        async with lock:
            if body.id.startswith("texture:") and re.fullmatch(
                r"texture:[a-f0-9]{64}", body.id
            ):
                path = root / "materials" / f"{body.id[8:]}.json"
            elif body.id.startswith("file:"):
                entry = (await asyncio.to_thread(library.files)).get(body.id[5:])
                if not entry or entry["item"]["source"] != "imported":
                    raise ApiError(404, "assetMissing")
                path = entry["path"].with_suffix(".json")
            else:
                raise ApiError(422, "chooseAsset")
            if (
                not path.resolve().is_relative_to(root)
                or not path.is_file()
                or path.is_symlink()
            ):
                raise ApiError(404, "assetRecordMissing")
            try:
                data = json.loads(
                    await asyncio.to_thread(path.read_text, encoding="utf-8")
                )
                if body.name is not None:
                    if not body.name.strip():
                        raise ApiError(422, "assetNameRequired")
                    data.pop("name_key", None)
                    data["name"] = body.name.strip()
                if body.archived is not None:
                    data["archived"] = body.archived
                temporary = path.with_suffix(".json.tmp")
                await asyncio.to_thread(
                    temporary.write_text,
                    json.dumps(data, ensure_ascii=False),
                    encoding="utf-8",
                )
                await asyncio.to_thread(temporary.replace, path)
            except (ValueError, OSError, TypeError) as exc:
                raise ApiError(422, "assetDamaged") from exc
            await asyncio.to_thread(library.files)
        return {"ok": True}
