"""Encode complete, isolated UI recordings into a coherent README media set."""

import argparse
import json
import os
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont, ImageOps

ROOT = Path(__file__).resolve().parents[1]
SOURCE = Path(os.getenv("README_RECORDING_DIR", ROOT / "data/readme-recording"))
TARGET = ROOT / "docs/images"
GROUPS = {
    "showcase": ("01", "空间预览", "SPACE", "workbench.webp"),
    "recognition": ("02", "户型图转 3D", "FLOOR PLAN", "recognition-poster.webp"),
    "white-model": ("03", "白模与原图对照", "WHITE MODEL", "white-model-poster.webp"),
    "furniture": ("04", "家具素材", "CATALOG", "furniture-poster.webp"),
    "materials": ("05", "材质搭配", "MATERIALS", "materials-poster.webp"),
    "diy": ("06", "家具创作", "FURNITURE DIY", "diy-poster.webp"),
    "ai-connections": ("07", "模型接入", "CONNECTIONS", "ai-connections-poster.webp"),
    "gaussian": ("08", "高斯溅射", "GAUSSIAN DIY", "gaussian-poster.webp"),
}


def font(size):
    for p in (
        "C:/Windows/Fonts/msyh.ttc",
        "/System/Library/Fonts/PingFang.ttc",
        "/System/Library/Fonts/Hiragino Sans GB.ttc",
        "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
    ):
        if Path(p).exists():
            return ImageFont.truetype(p, size)
    return ImageFont.load_default(size=size)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("group", nargs="?", choices=GROUPS)
    group = parser.parse_args().group
    names = [group] if group else [
        name for name in GROUPS
        if name not in {"recognition", "white-model"} or (SOURCE / f"{name}.json").is_file()
    ]
    manifests = {
        name: json.loads((SOURCE / f"{name}.json").read_text(encoding="utf-8-sig"))
        for name in names
    }
    for name, m in manifests.items():
        if (
            m.get("schema") != 2
            or m.get("status") != "complete"
            or not m.get("frames")
            or m.get("errors")
            or m.get("blocked_writes")
        ):
            raise ValueError(f"{name}: 录制尚未完整通过，不发布不完整 GIF")
        for item in m["frames"]:
            if not Path(item["file"]).is_file():
                raise FileNotFoundError(item["file"])
    TARGET.mkdir(parents=True, exist_ok=True)
    summary = []
    for name, m in manifests.items():
        number, title, english, poster = GROUPS[name]
        labels = list(dict.fromkeys(x["label"] for x in m["frames"]))
        scenes = []
        for item in m["frames"]:
            with Image.open(item["file"]) as image:
                image = image.convert("RGB")
                if name == "recognition":
                    scenes.append(ImageOps.pad(image, (1024, 620), method=Image.Resampling.LANCZOS, color="white"))
                    continue
                h = round(image.height * 1024 / image.width)
                scenes.append(image.resize((1024, h), Image.Resampling.LANCZOS))
        height = max(x.height for x in scenes)
        duration = sum(x["duration"] for x in m["frames"])
        elapsed = 0
        frames = []
        for image, item in zip(scenes, m["frames"]):
            frame = Image.new("RGB", (1024, height + 66), "#16493c")
            frame.paste(image, (0, 0))
            d = ImageDraw.Draw(frame)
            d.rounded_rectangle((20, height + 15, 54, height + 49), 9, fill="#f1c47c")
            d.text((37, height + 32), number, anchor="mm", font=font(16), fill="#163e34")
            d.text((68, height + 12), title, font=font(16), fill="#fffaf0")
            d.text((68, height + 36), english, font=font(10), fill="#b4d2c6")
            d.line((234, height + 15, 234, height + 49), fill="#447266")
            d.text((256, height + 32), item["label"], anchor="lm", font=font(19), fill="#fffaf0")
            step = labels.index(item["label"]) + 1
            d.text(
                (1000, height + 32),
                f"{step:02d} / {len(labels):02d}",
                anchor="rm",
                font=font(14),
                fill="#d5e9df",
            )
            elapsed += item["duration"]
            d.rectangle(
                (0, height + 63, round(1024 * elapsed / duration), height + 65),
                fill="#f1c47c",
            )
            frames.append(frame)
        if name == "recognition":
            # Preserve the thin, saturated opening marks alongside the muted GLB frames.
            indexed = [
                f.quantize(colors=256, method=Image.Quantize.MAXCOVERAGE)
                for f in frames
            ]
        else:
            strip = Image.new("RGB", (256, 192 * len(frames)))
            for i, f in enumerate(frames):
                strip.paste(f.resize((256, 192)), (0, i * 192))
            palette = strip.quantize(colors=256, method=Image.Quantize.MEDIANCUT)
            indexed = [
                f.quantize(palette=palette, dither=Image.Dither.NONE) for f in frames
            ]
        target = TARGET / f"{name}.gif"
        indexed[0].save(
            target,
            save_all=True,
            append_images=indexed[1:],
            duration=[x["duration"] for x in m["frames"]],
            loop=0,
            optimize=True,
            disposal=1,
        )
        cover = frames[2] if name == "white-model" else frames[0]
        if name == "recognition":
            cover = Image.new("RGB", (1024, 362), "#f5f3ec")
            draw = ImageDraw.Draw(cover)
            for x, scene, caption in [(0, scenes[0], "合成户型原图"), (512, scenes[-1], "同一户型的三维成品")]:
                cover.paste(scene.resize((512, 310), Image.Resampling.LANCZOS), (x, 0))
                draw.text((x + 24, 325), caption, font=font(16), fill="#294e3d")
        cover.save(TARGET / poster, format="WEBP", quality=88, method=6)
        for index in sorted({0, len(indexed) // 2, len(indexed) - 1}):
            indexed[index].convert("RGB").save(SOURCE / f"{name}-qa-{index}.png")
        with Image.open(target) as check:
            total = 0
            for i in range(check.n_frames):
                check.seek(i)
                check.load()
                total += check.info.get("duration", 0)
            if abs(total - duration) > len(frames) * 10:
                raise ValueError(f"{name}: 动画时长异常")
            summary.append(
                {
                    "name": name,
                    "frames": check.n_frames,
                    "size": check.size,
                    "duration_ms": total,
                    "bytes": target.stat().st_size,
                }
            )
    if "showcase" in manifests:
        with Image.open(SOURCE / "showcase-canvas.png") as image:
            image = image.convert("RGB")
            image.thumbnail((1200, 900), Image.Resampling.LANCZOS)
            image.save(TARGET / "showcase-garden.webp", quality=89, method=6)
    (SOURCE / "media-report.json").write_text(
        json.dumps(
            {"groups": summary, "total_gif_bytes": sum(x["bytes"] for x in summary)},
            ensure_ascii=False,
            indent=2,
        ),
        encoding="utf-8",
    )
    print(
        json.dumps(
            {"groups": summary, "total_gif_bytes": sum(x["bytes"] for x in summary)},
            ensure_ascii=False,
        )
    )


if __name__ == "__main__":
    main()
