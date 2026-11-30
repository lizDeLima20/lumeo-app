#!/usr/bin/env python3
"""Run the MobileSAM encoder/decoder ONNX pair with text-region prompts.

The prompt boxes are deliberately external input: in Lumeo they come from the
existing offline OCR pass. MobileSAM, not OCR, supplies every output pixel of
the instance mask.
"""

from __future__ import annotations

import argparse
import json
import time
from pathlib import Path

import numpy as np
import onnxruntime as ort
from PIL import Image, ImageDraw, ImageFont


def resized_longest_side(image: Image.Image, side: int = 1024) -> tuple[Image.Image, float]:
    scale = side / max(image.width, image.height)
    size = (round(image.width * scale), round(image.height * scale))
    return image.resize(size, Image.Resampling.BILINEAR), scale


def run() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--encoder", type=Path, required=True)
    parser.add_argument("--decoder", type=Path, required=True)
    parser.add_argument("--image", type=Path, required=True)
    parser.add_argument("--prompts", type=Path, required=True)
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--threshold", type=float, default=0.0)
    parser.add_argument("--expand-x", type=float, default=0.0, help="Horizontal prompt padding as a share of OCR-box width")
    parser.add_argument("--expand-y", type=float, default=0.0, help="Vertical prompt padding as a share of OCR-box height")
    args = parser.parse_args()

    image = Image.open(args.image).convert("RGB")
    resized, scale = resized_longest_side(image)
    pixels = np.asarray(resized, dtype=np.float32)
    encoder = ort.InferenceSession(str(args.encoder), providers=["CPUExecutionProvider"])
    decoder = ort.InferenceSession(str(args.decoder), providers=["CPUExecutionProvider"])

    started = time.perf_counter()
    embedding = encoder.run(None, {"input_image": pixels})[0]
    encoder_ms = (time.perf_counter() - started) * 1000

    prompts = json.loads(args.prompts.read_text(encoding="utf-8"))
    output = args.output
    output.mkdir(parents=True, exist_ok=True)
    overlay = np.zeros((image.height, image.width, 4), dtype=np.uint8)
    source = np.asarray(image.convert("RGBA"))
    palette = [(255, 45, 85), (0, 199, 190), (255, 204, 0), (88, 86, 214), (52, 199, 89)]
    results: list[dict[str, object]] = []
    decoder_times: list[float] = []

    for index, prompt in enumerate(prompts):
        x0, y0, x1, y1 = [float(value) for value in prompt["box"]]
        padding_x = max(6.0, (x1 - x0) * args.expand_x) if args.expand_x else 0.0
        padding_y = max(6.0, (y1 - y0) * args.expand_y) if args.expand_y else 0.0
        x0, y0 = max(0.0, x0 - padding_x), max(0.0, y0 - padding_y)
        x1, y1 = min(float(image.width), x1 + padding_x), min(float(image.height), y1 + padding_y)
        coords = np.asarray([[[x0 * scale, y0 * scale], [x1 * scale, y1 * scale]]], dtype=np.float32)
        labels = np.asarray([[2, 3]], dtype=np.float32)
        started = time.perf_counter()
        masks, scores, _ = decoder.run(None, {
            "image_embeddings": embedding,
            "point_coords": coords,
            "point_labels": labels,
            "mask_input": np.zeros((1, 1, 256, 256), dtype=np.float32),
            "has_mask_input": np.zeros((1,), dtype=np.float32),
            "orig_im_size": np.asarray([image.height, image.width], dtype=np.float32),
        })
        decoder_times.append((time.perf_counter() - started) * 1000)
        mask = masks[0, 0] > args.threshold
        ys, xs = np.where(mask)
        if not len(xs):
            results.append({"id": prompt.get("id", str(index)), "score": float(scores[0, 0]), "empty": True})
            continue
        bounds = [int(xs.min()), int(ys.min()), int(xs.max()) + 1, int(ys.max()) + 1]
        bx0, by0, bx1, by1 = bounds
        color = palette[index % len(palette)]
        overlay[mask] = (*color, 105)
        crop = source[by0:by1, bx0:bx1].copy()
        crop[:, :, 3] = np.where(mask[by0:by1, bx0:bx1], 255, 0).astype(np.uint8)
        Image.fromarray(crop).save(output / f"instance-{index:02d}-{prompt.get('id', index)}.png")
        results.append({
            "id": prompt.get("id", str(index)),
            "score": float(scores[0, 0]),
            "prompt": [x0, y0, x1, y1],
            "bounds": bounds,
            "pixels": int(mask.sum()),
            "coverage": round(float(mask[by0:by1, bx0:bx1].mean()), 6),
        })

    composed = Image.alpha_composite(image.convert("RGBA"), Image.fromarray(overlay, "RGBA"))
    draw = ImageDraw.Draw(composed)
    font = ImageFont.load_default()
    for index, result in enumerate(results):
        if "bounds" not in result:
            continue
        color = palette[index % len(palette)]
        x0, y0, x1, y1 = result["bounds"]
        draw.rectangle((x0, y0, x1, y1), outline=(*color, 255), width=2)
        draw.text((x0 + 2, max(0, y0 - 14)), f"{result['id']} {result['score']:.2f}", fill=(*color, 255), font=font)
    composed.save(output / "overlay.png")
    report = {
        "image": str(args.image),
        "encoder": str(args.encoder),
        "decoder": str(args.decoder),
        "provider": encoder.get_providers(),
        "original_size": [image.width, image.height],
        "resized_size": [resized.width, resized.height],
        "encoder_ms": round(encoder_ms, 2),
        "decoder_ms": [round(value, 2) for value in decoder_times],
        "decoder_mean_ms": round(float(np.mean(decoder_times)), 2) if decoder_times else 0,
        "instances": results,
    }
    (output / "report.json").write_text(json.dumps(report, indent=2), encoding="utf-8")
    print(json.dumps({key: report[key] for key in ("original_size", "resized_size", "encoder_ms", "decoder_mean_ms")}, indent=2))


if __name__ == "__main__":
    run()
