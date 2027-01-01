"""Portable, validated project archives. Import always creates a new project."""

import asyncio
import hashlib
import io
import json
import re
import zipfile
from typing import Annotated, Literal
from uuid import uuid4

from fastapi import File, Request, UploadFile
from PIL import Image
from pydantic import ValidationError

from .archive_limits import MAX_COMPRESSED, MAX_ENTRIES, MAX_UNCOMPRESSED
from .config import ROOT
from .data_schema import SCHEMA_VERSION, IncompatibleData, load_project
from .library_models import load_glb
from .project_labels import project_label
from .public_errors import ApiError, diagnostic
from .schemas import (
    DesignIntent,
    Furnishing,
    JobOptions,
    Layout,
    ManualEditRequest,
    signed_area,
)
from .skills import request_language
from .workspace import register_workspace


def read_project_archive(content):
    if len(content) > MAX_COMPRESSED:
        raise ValueError(diagnostic("projectLimit"))
    try:
        with zipfile.ZipFile(io.BytesIO(content)) as archive:
            infos = archive.infolist()
            if len(infos) > MAX_ENTRIES or sum(i.file_size for i in infos) > MAX_UNCOMPRESSED:
                raise ValueError(diagnostic("archiveExpandedLimit"))
            if len({i.filename for i in infos}) != len(infos):
                raise ValueError(diagnostic("archiveDuplicates"))
            for item in infos:
                if item.filename.startswith(
                    ("/", "\\")
                ) or ".." in item.filename.replace("\\", "/").split("/"):
                    raise ValueError(diagnostic("archiveInvalidName"))
            for name, limit in [
                ("layout.json", 2 * 1024 * 1024),
                ("source.png", 20 * 1024 * 1024),
            ]:
                if archive.getinfo(name).file_size > limit:
                    raise ValueError(diagnostic("archiveLayoutLimit"))
            data = load_project(archive.read("layout.json"))
            if not isinstance(data, dict):
                raise TypeError("Invalid layout document")
            layout = Layout.model_validate(
                {k: v for k, v in data.items() if k in Layout.model_fields}
            )
            furniture = Furnishing.model_validate(
                {
                    "items": data.get("furniture", []),
                    "notes": data.get("furniture_notes", []),
                }
            )
            # Validate references and dimensions before writing any project data.
            ManualEditRequest(name="import", layout=layout, furniture=furniture)
            snapshots = {}
            for f in [*furniture.items, *layout.presentation_layers]:
                if not f.asset_id:
                    continue
                if not re.fullmatch(r"snapshot:[a-f0-9]{64}", f.asset_id):
                    raise ValueError(diagnostic("archiveFurnitureReference"))
                digest = f.asset_id.split(":")[1]
                path = f"furniture/{digest}.glb"
                if archive.getinfo(path).file_size > 100 * 1024 * 1024:
                    raise ValueError(diagnostic("glbLimit"))
                raw = archive.read(path)
                if hashlib.sha256(raw).hexdigest() != digest:
                    raise ValueError(diagnostic("archiveFurnitureIntegrity"))
                load_glb(raw)
                snapshots[digest] = raw
            textures = {}
            references = [r.floor_material for r in layout.rooms]
            for w in layout.walls:
                references.extend(
                    [
                        w.wall_material,
                        w.material_left,
                        w.material_right,
                        *[r.material for r in w.finish_regions],
                    ]
                )
            for ref in set(references):
                if not ref or not ref.startswith("texture:"):
                    continue
                digest = ref.split(":")[1]
                name = f"textures/{digest}.png"
                if archive.getinfo(name).file_size > 10 * 1024 * 1024:
                    raise ValueError(diagnostic("textureLimit"))
                raw = archive.read(name)
                if hashlib.sha256(raw).hexdigest() != digest:
                    raise ValueError(diagnostic("archiveTextureIntegrity"))
                with Image.open(io.BytesIO(raw)) as image:
                    if image.format != "PNG" or image.width * image.height > 16_000_000:
                        raise ValueError(diagnostic("archiveTextureFormat"))
                    image.verify()
                textures[digest] = raw
            options = JobOptions(
                creation_mode=data.get("creation_mode"),
                style=data.get("style_choice", data.get("style", "natural")),
                style_description=data.get("style_description", ""),
                render_style=data.get("style", "natural"),
                furniture_mode=data.get("furniture_mode", "library"),
            )
            return (
                layout,
                furniture,
                options,
                archive.read("source.png"),
                snapshots,
                textures,
            )
    except (
        KeyError, TypeError, OSError, RuntimeError, zipfile.BadZipFile, ValidationError,
        Image.DecompressionBombError,
    ) as exc:
        raise ValueError(diagnostic("importProject")) from exc


def archived_intent(content, layout):
    """Only restore exclusions for matching room IDs and uses from an optional report."""
    if not layout.room_uses:
        return None
    try:
        with zipfile.ZipFile(io.BytesIO(content)) as archive:
            report = archive.getinfo("quality-report.json")
            if report.file_size > 2 * 1024 * 1024:
                return None
            data = json.loads(archive.read(report))
            if isinstance(data, dict):
                return DesignIntent.for_saved_layout(layout, data.get("design_intent"))
    except (ValueError, KeyError, OSError, RuntimeError, zipfile.BadZipFile, RecursionError):
        return None


def install_transfer_routes(app, store, settings, public, normalize_image):
    @app.post("/api/projects/sample", status_code=201)
    async def copy_sample(request: Request, creation_mode: Literal["model", "roam"] = "model"):
        from PIL import ImageDraw

        from scripts.build_showcase import document

        from .consistency import verify_export
        from .lighting_summary import model_lighting_summary
        from .quality import finish_design
        from .sample_layers import preserve_sample, write_editable_sample

        language = request_language(request)
        data = await asyncio.to_thread(
            preserve_sample, document(language), ROOT / "public/models/forest-home-v3.glb",
            settings.data_dir / "library", language,
        )
        layout = Layout.model_validate(
            {k: v for k, v in data.items() if k in Layout.model_fields}
        )
        furniture = Furnishing.model_validate(
            {"items": data.get("furniture", []), "notes": []}
        )
        identifier = uuid4().hex
        workspace = settings.workspace(identifier)
        workspace.mkdir(parents=True)
        await asyncio.to_thread(
            write_editable_sample,
            ROOT / "public/models/forest-home-v3.glb",
            settings.data_dir / "library",
            workspace / "model.glb",
            data,
        )
        data = {
            "schema_version": SCHEMA_VERSION,
            **layout.model_dump(),
            "furniture": furniture.model_dump()["items"],
            "style": "natural",
            "furniture_mode": "library",
        }
        (workspace / "layout.json").write_text(
            json.dumps(data, ensure_ascii=False), encoding="utf-8"
        )
        (workspace / "manifest.json").write_text(
            json.dumps(
                {
                    "source": "authored_sample",
                    "note": project_label("sampleNote"),
                },
                ensure_ascii=False,
            ),
            encoding="utf-8",
        )
        points = data["outline"]
        low = [min(p[k] for p in points) for k in ["x", "y"]]
        high = [max(p[k] for p in points) for k in ["x", "y"]]
        scale = 940 / max(b - a for a, b in zip(low, high))
        image = Image.new("RGB", (1000, 1000), "white")
        draw = ImageDraw.Draw(image)
        transform = lambda p: (
            (p["x"] - low[0]) * scale + 30,
            (p["y"] - low[1]) * scale + 30,
        )
        for room in data["rooms"]:
            draw.polygon(
                [transform(p) for p in room["polygon"]],
                fill="#e9e4d4",
                outline="#b3bdad",
            )
        for w in data["walls"]:
            draw.line(
                [transform(w["start"]), transform(w["end"])],
                fill="#354f40",
                width=max(2, round(w["thickness"] * scale)),
            )
        image.save(workspace / "source.png")
        _, _, quality = await asyncio.to_thread(finish_design, layout, furniture, automatic=False)
        quality.update(await asyncio.to_thread(
            model_lighting_summary, workspace / "model.glb", [light.id for light in layout.lights]
        ))
        consistency = await asyncio.to_thread(verify_export, data, workspace / "model.glb")
        consistency.update(source_reviewed=False, source_kind="authored_sample")
        (workspace / "quality-report.json").write_text(json.dumps(quality, ensure_ascii=False), encoding="utf-8")
        (workspace / "consistency-report.json").write_text(json.dumps(consistency, ensure_ascii=False), encoding="utf-8")
        await register_workspace(
            store, workspace,
            identifier,
            f"{layout.title.split(' · ')[0]} · {project_label('copy')}",
            JobOptions(style="natural", creation_mode=creation_mode, output_language=language).model_dump(),
        )
        await store.update(
            identifier,
            status="succeeded",
            progress=100,
            stage_code="sample_copy",
            result={
                "title": layout.title,
                "area": round(abs(signed_area(layout.outline)), 1),
                "room_count": len(layout.rooms),
                "model_url": f"/api/jobs/{identifier}/artifacts/model.glb",
                "layout_url": f"/api/jobs/{identifier}/artifacts/layout.json",
                "quality": quality,
                "quality_url": f"/api/jobs/{identifier}/artifacts/quality-report.json",
                "consistency": consistency,
                "consistency_url": f"/api/jobs/{identifier}/artifacts/consistency-report.json",
            },
            message_code="sample",
        )
        return public(await store.get(identifier))

    @app.post("/api/projects/import", status_code=201)
    async def import_project(request: Request, file: Annotated[UploadFile, File()]):
        content = bytearray()
        try:
            while chunk := await file.read(1024 * 1024):
                content.extend(chunk)
                if len(content) > MAX_COMPRESSED:
                    raise ApiError(413, "projectLimit")
        finally:
            await file.close()
        try:
            (
                layout,
                furniture,
                options,
                source,
                snapshots,
                textures,
            ) = await asyncio.to_thread(read_project_archive, content)
            options.output_language = request_language(request)
            intent = await asyncio.to_thread(archived_intent, content, layout)
            source = await asyncio.to_thread(normalize_image, source)
        except IncompatibleData:
            raise
        except ValueError as exc:
            raise ApiError(422, "importProject", detail=exc) from exc
        identifier = uuid4().hex
        workspace = settings.workspace(identifier)
        workspace.mkdir(parents=True)
        (workspace / "source.png").write_bytes(source)
        library = settings.data_dir / "library"
        library.mkdir(parents=True, exist_ok=True)
        texture_root = settings.data_dir / "materials"
        texture_root.mkdir(parents=True, exist_ok=True)
        for digest, data in textures.items():
            (texture_root / f"{digest}.png").write_bytes(data)
            if not (texture_root / f"{digest}.json").exists():
                (texture_root / f"{digest}.json").write_text(
                    json.dumps({"name_key": "restoredTexture"}, ensure_ascii=False),
                    encoding="utf-8",
                )
        for digest, data in snapshots.items():
            temporary = library / f"{uuid4().hex}.tmp"
            temporary.write_bytes(data)
            temporary.replace(library / f"{digest}.glb")
        (workspace / "rebuild-seed.json").write_text(
            json.dumps(
                {
                    "layout": layout.model_dump(),
                    "furniture": furniture.model_dump(),
                    "operation": "import",
                    "schema_version": SCHEMA_VERSION,
                    **({"design_intent": intent.model_dump()} if intent else {}),
                    "preserve_design": True,
                    "render_style": options.render_style,
                },
                ensure_ascii=False,
            ),
            encoding="utf-8",
        )
        await register_workspace(
            store, workspace,
            identifier,
            f"{layout.title} · {project_label('restoredCopy')}"[:120],
            options.model_dump(),
            message_code="imported",
        )
        request.app.state.runner.schedule(identifier)
        return public(await store.get(identifier))
