"""Select an already rendered view of furniture visible from both room stations."""

import io

from PIL import Image


def panorama_style(context, prompt):
    """Preset wording can change. Only custom styles are identified by their text."""
    preset = context.get("stylePreset")
    return (
        preset,
        None if preset else prompt.strip(),
        context.get("exterior") or "auto",
        context.get("exteriorDescription"),
    )


def shared_furniture_reference(gallery, record):
    ctx = record["context"]
    anchors = ctx.get("anchors")
    if not anchors or not ctx.get("projectId") or not ctx.get("roomId"):
        return None
    targets = {(a["room"], a["index"], a["kind"]): a for a in anchors}
    style = panorama_style(ctx, record["prompt"])
    candidates = []
    for source in gallery.list(None):
        old = source["context"]
        if (
            source["status"] != "ready"
            or source["archived"]
            or old.get("framing") != "panorama"
            or old.get("projectId") != ctx["projectId"]
            or old.get("roomId") == ctx["roomId"]
            or panorama_style(old, source["prompt"]) != style
            or old.get("lighting") != ctx.get("lighting")
        ):
            continue
        for anchor in old.get("anchors") or []:
            target = targets.get((anchor["room"], anchor["index"], anchor["kind"]))
            if not target or anchor["room"] not in (ctx["roomId"], old.get("roomId")):
                continue
            score = (
                bool(
                    record.get("batch_id")
                    and record["batch_id"] == source.get("batch_id")
                ),
                anchor["kind"] in ("table", "sofa", "bed"),
                min(anchor["span"], target["span"]),
                anchor["span"],
            )
            candidates.append((score, source, anchor, target))
    for _, source, anchor, target in sorted(
        candidates, key=lambda c: c[0], reverse=True
    ):
        path = gallery.media_file(source["id"], "result.png")
        if path is None:
            continue
        try:
            with Image.open(path, formats=["PNG"]) as image:
                # Crop around the source object and its surrounding furniture.
                # Wrap longitude so the crop also works on the panorama seam.
                w, h = image.size
                cw = max(1, round(w * min(120, max(65, anchor["span"] * 2)) / 360))
                ch = min(h, max(1, round(cw * 0.88)))
                left = round(anchor["x"] * w / 100 - cw / 2) % w
                top = max(0, min(h - ch, round(anchor["y"] * h / 100 - ch * 0.62)))
                crop = Image.new("RGB", (cw, ch))
                first = min(w - left, cw)
                crop.paste(image.crop((left, top, left + first, top + ch)))
                if first < cw:
                    crop.paste(image.crop((0, top, cw - first, top + ch)), (first, 0))
                crop.thumbnail((768, 768))
                out = io.BytesIO()
                crop.save(out, format="JPEG", quality=90)
                return out.getvalue(), {k: target[k] for k in ("kind", "x", "y")}
        except (OSError, ValueError, Image.DecompressionBombError):
            continue
    return None
