#!/usr/bin/env python3
"""Render a diagnostic overlay from real MobileSAM instance PNGs and scene bounds.

This is an offline evidence tool only; the app persists the same relationships in LIMA.
"""
from __future__ import annotations

import argparse
import json
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--page", type=Path, required=True)
    parser.add_argument("--instances", type=Path, required=True)
    parser.add_argument("--report", type=Path, required=True)
    parser.add_argument("--crop-top", type=int, default=0)
    parser.add_argument("--crop-bottom", type=int)
    parser.add_argument("--scenes", required=True, help="JSON normalized scene bounds")
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()

    original = Image.open(args.page).convert("RGBA")
    canvas = original.crop((0, args.crop_top, original.width, args.crop_bottom or original.height))
    draw = ImageDraw.Draw(canvas, "RGBA")
    font = ImageFont.load_default()
    scenes = json.loads(args.scenes)
    palette = [(255, 70, 70), (0, 170, 255), (255, 190, 0), (70, 210, 100), (180, 80, 230)]
    for index, scene in enumerate(scenes):
        colour = palette[index % len(palette)]
        x0, y0 = int(scene["x"] * canvas.width), int(scene["y"] * canvas.height)
        x1, y1 = int((scene["x"] + scene["width"]) * canvas.width), int((scene["y"] + scene["height"]) * canvas.height)
        draw.rectangle((x0, y0, x1, y1), outline=(*colour, 255), width=3)
        draw.text((x0 + 4, y0 + 4), f"Cena {index + 1}", fill=(*colour, 255), font=font)

    report = json.loads(args.report.read_text(encoding="utf-8"))
    for index, item in enumerate(report["instances"]):
        x0, y0, x1, y1 = item["bounds"]
        image = Image.open(args.instances / f"instance-{index:02d}-{item['id']}.png").convert("RGBA")
        canvas.alpha_composite(image, (x0, y0 - args.crop_top))
        draw.rectangle((x0, y0 - args.crop_top, x1, y1 - args.crop_top), outline=(255, 0, 210, 255), width=1)
        draw.text((x0 + 2, max(0, y0 - args.crop_top - 12)), item["id"], fill=(255, 0, 210, 255), font=font)
    args.output.parent.mkdir(parents=True, exist_ok=True)
    canvas.convert("RGB").save(args.output)


if __name__ == "__main__":
    main()
