"""Immutable local texture assets; only decoded image pixels are retained."""

import asyncio
import hashlib
import io
import json
import re
from pathlib import Path

from fastapi import Form, UploadFile
from fastapi.responses import FileResponse, Response
from PIL import Image, ImageOps, UnidentifiedImageError

from .ai_credentials import atomic_private_write
from .project_labels import project_label
from .public_errors import ApiError, diagnostic, diagnostic_language
from .surface_design import SurfaceDesign, embedded_design, render_surface

_LABELS = json.loads(
    (Path(__file__).resolve().parents[2] / "shared/texture-labels.json").read_text(encoding="utf-8")
)


def _texture_labels(design, language):
    """Keep the original display fields for clients that don't render recipes."""
    if not design:
        return {"sub": _LABELS["importedTexture"][language], "usage": _LABELS["wallAndFloor"][language]}
    text = _LABELS["textureInfo"][language]
    for key, value in (
        ("origin", _LABELS[f"origin_{design.origin}"][language]),
        ("repeat", design.repeat),
        ("rotation", design.rotation),
    ):
        text = text.replace("{{" + key + "}}", str(value))
    return {"sub": text, "usage": _LABELS[f"usage_{design.category}"][language]}


def texture_folder(settings):
    return settings.data_dir / "materials"


def texture_info(path, language=None):
    identifier = path.stem
    info = json.loads(path.read_text(encoding="utf-8"))
    result = {
        **info,
        "id": f"texture:{identifier}",
        "surface": f"texture:{identifier}",
        "color": "#ffffff",
        "texture": "custom",
        "family": "custom_texture",
        "finish": "matte",
        "roughness": 0.8,
        "type": "walls",
    }
    design = embedded_design(path.with_suffix(".png"))
    if design:
        result.update(
            name=design.name,
            type=design.category,
            categories=[design.category],
            family="diy_wall" if design.category == "walls" else "diy_floor",
            roughness=design.roughness,
            finish="satin" if design.roughness < 0.5 else "matte",
            recipe=design.model_dump(exclude_none=True),
            optics=design.optics.model_dump() if design.optics else None,
        )
        if design.optics and design.optics.transmission > 0:
            result["finish"] = "frosted" if design.roughness >= 0.3 else "clear_gloss"
        elif design.optics and design.optics.metalness > 0.5:
            result["finish"] = "metallic"
    result.update(_texture_labels(design, language or diagnostic_language.get()))
    if info.get("name_key"):
        result["name"] = project_label(info["name_key"], language)
    else:
        result["name"] = info.get("name") or result["name"]
    return result


def available_textures(settings, archived=False, *, language=None):
    items, unavailable = [], []
    for path in sorted(texture_folder(settings).glob("*.json")):
        if not re.fullmatch(r"[a-f0-9]{64}", path.stem):
            continue
        try:
            item = texture_info(path, language)
            if bool(item.get("archived")) == archived:
                items.append(item)
        except (OSError, ValueError, TypeError, KeyError):
            unavailable.append({
                "id": f"texture:{path.stem}",
                "error_code": "textureUnavailable",
                "message": diagnostic("textureUnavailable"),
            })
    return {"items": items, "unavailable": unavailable}


def install_texture_routes(app, settings):
    root = texture_folder(settings)

    async def save_texture(data, name):
        digest = hashlib.sha256(data).hexdigest()
        meta = root / f"{digest}.json"
        await asyncio.to_thread(atomic_private_write, meta.with_suffix(".png"), data)
        info = {"name": name} if name else {"name_key": "myTexture"}
        try:
            saved = json.loads(meta.read_text(encoding="utf-8"))
        except (FileNotFoundError, ValueError):
            saved = None
        # Reimporting identical pixels restores the original, including its user label.
        if isinstance(saved, dict) and (saved.get("name") or saved.get("name_key")):
            info = saved
        info.pop("archived", None)
        atomic_private_write(meta, json.dumps(info, ensure_ascii=False).encode())
        return texture_info(meta)

    @app.post("/api/materials/preview")
    async def preview(design: SurfaceDesign):
        try:
            data = await asyncio.to_thread(render_surface, design, settings.data_dir, size=720)
        except ValueError as exc:
            raise ApiError(422, "surfaceInvalid", detail=exc) from exc
        return Response(data, media_type="image/png")

    @app.post("/api/materials/design", status_code=201)
    async def save_design(design: SurfaceDesign):
        try:
            data = await asyncio.to_thread(render_surface, design, settings.data_dir)
        except ValueError as exc:
            raise ApiError(422, "surfaceInvalid", detail=exc) from exc
        return await save_texture(data, design.name)

    @app.get("/api/materials/custom")
    async def listing(archived: bool = False):
        return await asyncio.to_thread(available_textures, settings, archived)

    @app.get("/api/materials/custom/{digest}.png")
    async def image(digest: str):
        if not re.fullmatch(r"[a-f0-9]{64}", digest):
            raise ApiError(404, "textureMissing")
        path = root / f"{digest}.png"
        if not path.is_file():
            raise ApiError(404, "textureMissing")
        return FileResponse(path, media_type="image/png")

    @app.post("/api/materials/custom", status_code=201)
    async def upload(
        file: UploadFile, name: str = Form("", max_length=60)
    ):
        content = await file.read(10 * 1024 * 1024 + 1)
        await file.close()
        if len(content) > 10 * 1024 * 1024:
            raise ApiError(413, "textureLimit")

        def prepare():
            try:
                with Image.open(io.BytesIO(content)) as source:
                    if source.width * source.height > 16_000_000:
                        raise ValueError(diagnostic("texturePixels"))
                    if source.format not in {"PNG", "JPEG", "WEBP"}:
                        raise ValueError(diagnostic("textureFormat"))
                    image = ImageOps.exif_transpose(source).convert("RGB")
                    image.thumbnail((2048, 2048))
                    output = io.BytesIO()
                    image.save(output, format="PNG")
                    return output.getvalue()
            except (UnidentifiedImageError, OSError, Image.DecompressionBombError) as exc:
                raise ValueError(diagnostic("textureUnreadable")) from exc

        try:
            data = await asyncio.to_thread(prepare)
        except ValueError as exc:
            raise ApiError(422, "surfaceImage", detail=exc) from exc
        return await save_texture(data, name.strip())
