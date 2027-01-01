"""Human-readable project reports and version-specific download bundles."""

import asyncio
import csv
import html
import io
import json
import math
from contextlib import ExitStack
from tempfile import SpooledTemporaryFile
from uuid import UUID

from fastapi.responses import HTMLResponse, Response, StreamingResponse
from starlette.background import BackgroundTask

from .architecture import visible_document
from .archive_limits import PortableArchive
from .data_schema import read_project
from .dimension_status import dimension_label, furniture_size_label
from .languages import LANGUAGES
from .library_models import snapshot_file
from .plan_drawing import plan_dxf, plan_svg
from .public_errors import ApiError
from .report_labels import (
    ENGLISH_MATERIALS,
    REPORT_LABELS,
    ReportLanguage,
    furniture_name,
)
from .schemas import Point, signed_area
from .spatial.surface_catalog import MATERIALS


def material_name(identifier, lang="zh"):
    labels = REPORT_LABELS[lang]
    if (identifier or "").startswith("texture:"):
        return labels["custom"]
    if lang == "en" and identifier in ENGLISH_MATERIALS:
        return ENGLISH_MATERIALS[identifier]["name"]
    return MATERIALS.get(identifier, {}).get("name", identifier or labels["original"])


def floor_spec(room, lang="zh"):
    labels = REPORT_LABELS[lang]
    if room.get("floor_enabled") is False:
        return labels["noFloor"]
    direction = f"{labels['direction']} {room.get('floor_rotation', 0):g}°"
    if room.get("floor_pattern") != "tiles":
        return f"{labels['texture']} · {direction}"
    return (
        f"{room.get('floor_tile_width', 0.6) * 1000:g} × {room.get('floor_tile_depth', 0.6) * 1000:g} mm"
        f" · {labels['gap']} {room.get('floor_grout', 0.003) * 1000:g} mm"
        f" · {labels['grout']} {room.get('floor_grout_color', '#b9b5ad')} · {direction}"
    )


def report_html(job, data, lang="zh"):
    labels = REPORT_LABELS[lang]
    document_lang = LANGUAGES[lang]["tag"]

    def esc(value):
        return html.escape(str(value))

    def row(*values):
        return "<tr>" + "".join(f"<td>{esc(value)}</td>" for value in values) + "</tr>"

    def table(title, headers, rows):
        heading = "".join(f"<th>{labels[key]}</th>" for key in headers)
        return f"<h2>{labels[title]}</h2><table><tr>{heading}</tr>{rows}</table>"

    visible = visible_document(data)
    drawing = plan_svg(data, lang)
    room_rows = "".join(
        row(
            room["name"],
            f"{abs(signed_area([Point(**p) for p in room['polygon']])):.2f} m²",
            material_name(room.get("floor_material"), lang),
            floor_spec(room, lang),
        )
        for room in visible["rooms"]
    )
    room_names = {r["id"]: r["name"] for r in data["rooms"]}
    furniture_rows = "".join(
        row(
            furniture_name(item, lang),
            room_names.get(item["room_id"], item["room_id"]),
            f"{item['width']:.2f} × {item['depth']:.2f} × {item['height']:.2f} m",
            furniture_size_label(item, lang),
        )
        for item in visible["furniture"]
    )
    wall_rows = "".join(
        row(
            f"{labels['wall']} {index + 1}",
            f"{math.dist((wall['start']['x'], wall['start']['y']), (wall['end']['x'], wall['end']['y'])):.2f} m",
            material_name(wall.get("material_left") or wall.get("wall_material"), lang),
            material_name(wall.get("material_right") or wall.get("wall_material"), lang),
        )
        for index, wall in enumerate(data["walls"])
        if not wall.get("edit_hidden")
    )
    warnings = (job.get("result") or {}).get("quality", {}).get("issues", [])
    light_rows = "".join(
        row(
            light["name"],
            light.get("edit_group") or labels["ungrouped"],
            f"{light.get('lumens', 800):g} lm · {light.get('temperature', 3000)} K",
            labels["on" if light.get("enabled", True) else "off"],
        )
        for light in visible["lights"]
    )
    checks = "".join(f"<p>{esc(value)}</p>" for value in warnings) or f"<p>{labels['clear']}</p>"
    return f"""<!doctype html><html lang="{document_lang}"><meta charset="utf-8"><title>{esc(job["name"])} · {labels["title"]}</title>
<style>body{{font:15px/1.7 system-ui,sans-serif;color:#263d32;max-width:960px;margin:32px auto;padding:0 24px}}table{{border-collapse:collapse;width:100%}}td,th{{padding:10px;border-bottom:1px solid #ddd;text-align:left}}svg{{width:100%;height:420px}}small{{color:#66766b}}h2{{margin-top:32px}}@media print{{button{{display:none}}body{{margin:0}}tr{{break-inside:avoid}}}}</style>
<button onclick="window.print()">{labels["print"]}</button><h1>{esc(job["name"])}</h1>
<small>{labels["version"]} {esc(job["id"])} · {esc(job["created_at"])} · {labels["units"]}</small>
<h2>{labels["plan"]}</h2>{drawing}<small>{labels["visible"]}</small>
{table("floorHeading", ["room", "area", "floor", "pattern"], room_rows)}
{table("wallHeading", ["wall", "length", "sideA", "sideB"], wall_rows)}
<h2>{labels["dimensions"]}</h2><p>{esc(dimension_label(data, lang))}</p><p>{esc(data.get('scale_note', ''))}</p><p>{labels["verify"]}</p>
{table("list", ["furniture", "location", "size", "dimensions"], furniture_rows)}
{table("lighting", ["light", "group", "output", "night"], light_rows)}
<h2>{labels["checks"]}</h2>{checks}<p>{labels["note"]}</p></html>"""


def install_delivery_routes(app, store, settings):
    async def load(job_id):
        job = await store.get(job_id.hex)
        path = settings.workspace(job_id.hex) / "layout.json"
        if not job or job["status"] != "succeeded" or not path.is_file():
            raise ApiError(409, "finishVersion")
        return job, await asyncio.to_thread(read_project, path)

    @app.get("/api/jobs/{job_id}/report", response_class=HTMLResponse)
    async def report(job_id: UUID, lang: ReportLanguage = "zh"):
        job, data = await load(job_id)
        return report_html(job, data, lang)

    @app.get("/api/jobs/{job_id}/bundle")
    async def bundle(job_id: UUID, lang: ReportLanguage = "zh"):
        labels = REPORT_LABELS[lang]
        job, data = await load(job_id)

        def write_bundle(output):
            mode = job["options"].get("creation_mode")
            with PortableArchive(output) as archive:
                for filename in [
                    "model.glb",
                    "model.blend",
                    "layout.json",
                    "manifest.json",
                    "quality-report.json",
                    "consistency-report.json",
                    "source.png",
                ]:
                    path = settings.workspace(job_id.hex) / filename
                    if filename == "layout.json" and mode and mode != data.get("creation_mode"):
                        # Users can change the task category after building the model.
                        archive.writestr(filename, json.dumps({**data, "creation_mode": mode}, ensure_ascii=False))
                    elif path.is_file():
                        archive.write(path, filename)
                for item in [*data.get("furniture", []), *data.get("presentation_layers", [])]:
                    if (item.get("asset_id") or "").startswith("snapshot:"):
                        path = snapshot_file(
                            settings.data_dir / "library", item["asset_id"]
                        )
                        name = f"furniture/{path.name}"
                        if name not in archive.namelist():
                            archive.write(path, name)
                refs = [r.get("floor_material") for r in data["rooms"]]
                for w in data["walls"]:
                    refs.extend(
                        [
                            w.get("wall_material"),
                            w.get("material_left"),
                            w.get("material_right"),
                            *[r["material"] for r in w.get("finish_regions", [])],
                        ]
                    )
                for ref in set(refs):
                    if isinstance(ref, str) and ref.startswith("texture:"):
                        import re

                        if not re.fullmatch(r"texture:[a-f0-9]{64}", ref):
                            continue
                        name = f"{ref.split(':')[1]}.png"
                        archive.write(
                            settings.data_dir / "materials" / name, f"textures/{name}"
                        )
                archive.writestr(labels["title"] + ".html", report_html(job, data, lang))
                archive.writestr(labels["plan"] + ".svg", plan_svg(data, lang))
                archive.writestr(labels["drawingName"] + ".dxf", plan_dxf(data))
                rows = io.StringIO()
                writer = csv.writer(rows)
                writer.writerow([labels[key] for key in ("furniture", "roomId", "width", "depth", "height")])

                def safe(value):
                    text = str(value)
                    return (
                        "'" + text
                        if text.lstrip().startswith(("=", "+", "-", "@"))
                        else text
                    )

                writer.writerows(
                    [
                        safe(furniture_name(i, lang)),
                        safe(i["room_id"]),
                        i["width"],
                        i["depth"],
                        i["height"],
                    ]
                    for i in visible_document(data)["furniture"]
                )
                archive.writestr(labels["list"] + ".csv", rows.getvalue().encode("utf-8-sig"))
            output.seek(0)

        def pack():
            with ExitStack() as cleanup:
                output = cleanup.enter_context(SpooledTemporaryFile(max_size=8 * 1024 * 1024))
                write_bundle(output)
                # StreamingResponse owns the file only after packing succeeds.
                cleanup.pop_all()
                return output

        try:
            output = await asyncio.to_thread(pack)
        except (ValueError, OSError) as exc:
            raise ApiError(422, "exportFailed", detail=exc) from exc

        def chunks():
            while chunk := output.read(1024 * 1024):
                yield chunk

        return StreamingResponse(
            chunks(),
            media_type="application/zip",
            headers={
                "Content-Disposition": f'attachment; filename="design-{job_id.hex[:8]}.zip"'
            },
            background=BackgroundTask(output.close),
        )

    @app.get("/api/jobs/{job_id}/drawing/{format}")
    async def drawing(job_id: UUID, format: str, lang: ReportLanguage = "zh"):
        if format not in {"svg", "dxf"}:
            raise ApiError(404, "drawingFormat")
        _, data = await load(job_id)
        return Response(
            plan_svg(data, lang) if format == "svg" else plan_dxf(data),
            media_type="image/svg+xml" if format == "svg" else "application/dxf",
            headers={
                "Content-Disposition": f'attachment; filename="plan-{job_id.hex[:8]}.{format}"'
            },
        )
