#!/usr/bin/env python3
"""Reproducible ONNX instance-segmentation proof of concept for comic balloons.

This script deliberately does not use OCR to propose detections.  It decodes the
individual masks emitted by an Ultralytics YOLO segmentation export, applies
class-confidence filtering and NMS, and writes both an overlay and one
transparent PNG per detected instance.
"""

from __future__ import annotations

import argparse
import json
import time
from pathlib import Path

import numpy as np
import onnxruntime as ort
from PIL import Image, ImageDraw, ImageFont


def sigmoid(value: np.ndarray) -> np.ndarray:
    return 1.0 / (1.0 + np.exp(-np.clip(value, -30.0, 30.0)))


def letterbox(image: Image.Image, size: int) -> tuple[np.ndarray, float, int, int]:
    source = image.convert("RGB")
    ratio = min(size / source.width, size / source.height)
    width, height = round(source.width * ratio), round(source.height * ratio)
    resized = source.resize((width, height), Image.Resampling.BILINEAR)
    left, top = (size - width) // 2, (size - height) // 2
    canvas = Image.new("RGB", (size, size), (114, 114, 114))
    canvas.paste(resized, (left, top))
    tensor = np.asarray(canvas, dtype=np.float32).transpose(2, 0, 1)[None] / 255.0
    return tensor, ratio, left, top


def box_iou(one: np.ndarray, many: np.ndarray) -> np.ndarray:
    x0 = np.maximum(one[0], many[:, 0])
    y0 = np.maximum(one[1], many[:, 1])
    x1 = np.minimum(one[2], many[:, 2])
    y1 = np.minimum(one[3], many[:, 3])
    intersection = np.maximum(0, x1 - x0) * np.maximum(0, y1 - y0)
    one_area = max(0, one[2] - one[0]) * max(0, one[3] - one[1])
    many_area = np.maximum(0, many[:, 2] - many[:, 0]) * np.maximum(0, many[:, 3] - many[:, 1])
    return intersection / np.maximum(one_area + many_area - intersection, 1e-6)


def nms(boxes: np.ndarray, scores: np.ndarray, threshold: float) -> list[int]:
    order = scores.argsort()[::-1]
    keep: list[int] = []
    while order.size:
        current = int(order[0])
        keep.append(current)
        if order.size == 1:
            break
        rest = order[1:]
        order = rest[box_iou(boxes[current], boxes[rest]) <= threshold]
    return keep


def decode(
    prediction: np.ndarray,
    prototypes: np.ndarray,
    input_size: int,
    original_size: tuple[int, int],
    ratio: float,
    pad_x: int,
    pad_y: int,
    confidence: float,
    mask_threshold: float,
) -> list[dict[str, object]]:
    values = prediction[0]
    if values.shape[0] < values.shape[1]:
        values = values.T
    mask_channels = prototypes.shape[1]
    class_count = values.shape[1] - 4 - mask_channels
    if class_count <= 0:
        raise RuntimeError(f"Unexpected prediction shape {prediction.shape}")

    class_scores = values[:, 4 : 4 + class_count]
    scores = class_scores.max(axis=1)
    selected = scores >= confidence
    values, scores = values[selected], scores[selected]
    if not len(values):
        return []

    xywh = values[:, :4]
    boxes = np.column_stack(
        (
            xywh[:, 0] - xywh[:, 2] / 2,
            xywh[:, 1] - xywh[:, 3] / 2,
            xywh[:, 0] + xywh[:, 2] / 2,
            xywh[:, 1] + xywh[:, 3] / 2,
        )
    )
    kept = nms(boxes, scores, 0.5)
    boxes, scores, coefficients = boxes[kept], scores[kept], values[kept, -mask_channels:]

    proto = prototypes[0]
    proto_h, proto_w = proto.shape[1:]
    raw_masks = sigmoid(coefficients @ proto.reshape(mask_channels, -1)).reshape(-1, proto_h, proto_w)
    source_w, source_h = original_size
    results: list[dict[str, object]] = []
    for index, (box, score, raw_mask) in enumerate(zip(boxes, scores, raw_masks)):
        # Crop the prototype mask to this instance before interpolation.  Without
        # this step another balloon can leak into the selected instance.
        proto_box = box * np.array([proto_w / input_size, proto_h / input_size] * 2)
        px0, py0, px1, py1 = proto_box
        yy, xx = np.ogrid[:proto_h, :proto_w]
        raw_mask *= (xx >= px0) & (xx <= px1) & (yy >= py0) & (yy <= py1)
        mask_image = Image.fromarray(raw_mask.astype(np.float32), mode="F").resize(
            (input_size, input_size), Image.Resampling.BILINEAR
        )
        content_w, content_h = round(source_w * ratio), round(source_h * ratio)
        mask_image = mask_image.crop((pad_x, pad_y, pad_x + content_w, pad_y + content_h)).resize(
            (source_w, source_h), Image.Resampling.BILINEAR
        )
        mask = np.asarray(mask_image) >= mask_threshold
        ys, xs = np.where(mask)
        if not len(xs):
            continue
        results.append(
            {
                "index": index,
                "score": float(score),
                "bbox": [int(xs.min()), int(ys.min()), int(xs.max()) + 1, int(ys.max()) + 1],
                "mask": mask,
                "mask_pixels": int(mask.sum()),
            }
        )
    return results


def render(image: Image.Image, detections: list[dict[str, object]], output: Path) -> None:
    palette = [(255, 45, 85), (0, 199, 190), (255, 204, 0), (88, 86, 214), (52, 199, 89)]
    rgba = image.convert("RGBA")
    overlay = np.zeros((image.height, image.width, 4), dtype=np.uint8)
    draw = ImageDraw.Draw(rgba)
    output.mkdir(parents=True, exist_ok=True)
    for position, detection in enumerate(detections):
        color = palette[position % len(palette)]
        mask = detection.pop("mask")
        overlay[mask] = (*color, 105)
        x0, y0, x1, y1 = detection["bbox"]
        draw.rectangle((x0, y0, x1, y1), outline=(*color, 255), width=2)
        draw.text((x0 + 2, max(0, y0 - 13)), f"{position}:{detection['score']:.2f}", fill=(*color, 255), font=ImageFont.load_default())

        crop = np.asarray(image.convert("RGBA").crop((x0, y0, x1, y1))).copy()
        crop_mask = mask[y0:y1, x0:x1]
        crop[:, :, 3] = np.where(crop_mask, 255, 0).astype(np.uint8)
        Image.fromarray(crop).save(output / f"instance-{position:02d}.png")
        detection["mask_coverage"] = round(float(crop_mask.mean()), 6)
    rgba = Image.alpha_composite(rgba, Image.fromarray(overlay, "RGBA"))
    rgba.save(output / "overlay.png")


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--model", type=Path, required=True)
    parser.add_argument("--image", type=Path, required=True)
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--confidence", type=float, default=0.25)
    parser.add_argument("--mask-threshold", type=float, default=0.5)
    parser.add_argument("--runs", type=int, default=3)
    args = parser.parse_args()

    session = ort.InferenceSession(str(args.model), providers=["CPUExecutionProvider"])
    input_meta = session.get_inputs()[0]
    configured = input_meta.shape[-1]
    input_size = configured if isinstance(configured, int) else 640
    image = Image.open(args.image).convert("RGB")
    tensor, ratio, pad_x, pad_y = letterbox(image, input_size)

    elapsed: list[float] = []
    outputs = None
    for _ in range(args.runs + 1):
        started = time.perf_counter()
        outputs = session.run(None, {input_meta.name: tensor})
        elapsed.append((time.perf_counter() - started) * 1000)
    assert outputs is not None
    detections = decode(outputs[0], outputs[1], input_size, image.size, ratio, pad_x, pad_y, args.confidence, args.mask_threshold)
    args.output.mkdir(parents=True, exist_ok=True)
    render(image, detections, args.output)
    serializable = [{key: value for key, value in item.items() if key != "mask"} for item in detections]
    report = {
        "model": str(args.model),
        "image": str(args.image),
        "input_size": input_size,
        "confidence_threshold": args.confidence,
        "detections": serializable,
        "detection_count": len(serializable),
        "warmup_ms": round(elapsed[0], 2),
        "timed_runs_ms": [round(value, 2) for value in elapsed[1:]],
        "mean_ms": round(float(np.mean(elapsed[1:])), 2),
        "provider": session.get_providers(),
        "model_metadata": session.get_modelmeta().custom_metadata_map,
    }
    (args.output / "report.json").write_text(json.dumps(report, indent=2), encoding="utf-8")
    print(json.dumps({key: report[key] for key in ("model", "image", "detection_count", "mean_ms")}, indent=2))


if __name__ == "__main__":
    main()
