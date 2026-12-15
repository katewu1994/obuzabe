"""Offline hold proposals from a photo and optional saved detector boxes.

This module has no dependency on the manual annotations or route files.
All pixel coordinates refer to the displayed, EXIF-oriented photo.
"""
import argparse
import hashlib
import io
import json
from pathlib import Path

import cv2 as cv
import numpy as np
from PIL import Image, ImageOps


def decode(raw):
    with Image.open(io.BytesIO(raw), formats=["JPEG", "PNG", "WEBP"]) as image:
        if image.width * image.height > 16_000_000:
            raise ValueError("Image exceeds 16 MP")
        rgb = np.asarray(ImageOps.exif_transpose(image).convert("RGB"))
        return cv.cvtColor(rgb, cv.COLOR_RGB2BGR)


def tiles(image, count, overlap=0.2):
    """Overlapping tiles for local panel estimation, including a halo at seams."""
    height, width = image.shape[:2]
    sx, sy = width / count, height / count
    for row in range(count):
        for col in range(count):
            x, y = max(0, round((col - overlap / 2) * sx)), max(0, round((row - overlap / 2) * sy))
            x1, y1 = round((col + 1 + overlap / 2) * sx), round((row + 1 + overlap / 2) * sy)
            yield x, y, image[y:y1, x:x1]


def color_name(pixels):
    # Median chroma is less sensitive to a white bolt, glare, and cast shadow.
    hue, saturation, light = np.median(pixels, axis=0)
    if saturation < 52:
        return "white" if light >= 185 else "grey"
    if hue < 6 or hue >= 170:
        return "red"
    if hue < 20:
        return "orange"
    if hue < 37:
        return "yellow"
    if hue < 88:
        return "green"
    if hue <= 110:
        return "blue"
    return "purple" if hue < 150 else "pink"


def local_holds(image, count, threshold):
    # Keep the spatial thresholds relative to the frame and bound the
    # work per upload. Restore original coordinates before suppression.
    height, width = image.shape[:2]
    scale = min(1, 1600 / max(height, width))
    if scale < 1:
        image = cv.resize(image, None, fx=scale, fy=scale, interpolation=cv.INTER_AREA)
    short = min(image.shape[:2])
    kernel = max(5, round(0.073 * short) | 1)
    brush = np.ones((3, 3), np.uint8)
    for dx, dy, tile in tiles(image, count):
        smooth = cv.GaussianBlur(tile, (3, 3), .6)
        panel = cv.medianBlur(smooth, kernel)
        delta = cv.cvtColor(smooth, cv.COLOR_BGR2LAB).astype(np.float32) - cv.cvtColor(panel, cv.COLOR_BGR2LAB)
        contrast = np.linalg.norm(delta, axis=2)
        mask = cv.morphologyEx((contrast > threshold).astype(np.uint8), cv.MORPH_CLOSE, brush)
        contours, _ = cv.findContours(mask, cv.RETR_EXTERNAL, cv.CHAIN_APPROX_SIMPLE)
        hsv = cv.cvtColor(tile, cv.COLOR_BGR2HSV)
        for contour in contours:
            x, y, w, h = cv.boundingRect(contour)
            if x == 0 or y == 0 or x + w >= tile.shape[1] or y + h >= tile.shape[0]:
                continue  # discard truncated shapes on seams and wall boundaries
            if min(w, h) < max(5, 0.012 * short, 0.3 * max(w, h)) or max(w, h) > 0.11 * short:
                continue
            area = cv.contourArea(contour)
            if area < max(.00014 * short**2, .46 * w * h):
                continue
            interior = np.zeros((h, w), np.uint8)
            cv.drawContours(interior, [contour], 0, 1, -1, offset=(-x, -y))
            inside = cv.erode(interior, brush).astype(bool)
            if not inside.any():
                continue
            colors = hsv[y:y+h, x:x+w][inside]
            strength = float(np.median(contrast[y:y+h, x:x+w][inside]))
            # A local contrast score for NMS, not a calibrated probability.
            score = round(min(1, strength / (threshold * 3)) * area / (w * h), 4)
            outline = cv.approxPolyDP(contour, 0.75, True).reshape(-1, 2)
            outline = np.rint((outline + [dx, dy]) / scale).astype(int).tolist()
            x, y = x + dx, y + dy
            yield {
                "center": {"x": round((x + w / 2) / scale, 1), "y": round((y + h / 2) / scale, 1)},
                "bbox": [round(v / scale) for v in (x, y, x+w, y+h)],
                "outline": outline, "color": color_name(colors), "conf": score,
                "shape": "unknown", "shapeScore": 0,
            }


def overlaps(box, other, threshold):
    x0, y0, x1, y1 = box
    a0, b0, a1, b1 = other
    shared = max(0, min(x1, a1) - max(x0, a0)) * max(0, min(y1, b1) - max(y0, b0))
    area, other_area = (x1-x0)*(y1-y0), (a1-a0)*(b1-b0)
    # Also suppress small fragments inside existing detector boxes.
    return shared > threshold * (area + other_area - shared) or shared > .5 * min(area, other_area)


def model_holds(image, detector, count, confidence, side):
    """Optional local single-class YOLOv8 ONNX export, raw xywh + score."""
    model = cv.dnn.readNetFromONNX(str(detector))
    views = [(0, 0, image)]
    if count > 1:
        views.extend(tiles(image, count))
    for dx, dy, tile in views:
        h, w = tile.shape[:2]
        scale = side / max(w, h)
        resized = cv.resize(tile, (max(1, round(w*scale)), max(1, round(h*scale))))
        pad_x, pad_y = (side-resized.shape[1]) // 2, (side-resized.shape[0]) // 2
        frame = np.full((side, side, 3), 114, np.uint8)
        frame[pad_y:pad_y+resized.shape[0], pad_x:pad_x+resized.shape[1]] = resized
        model.setInput(cv.dnn.blobFromImage(frame, scalefactor=1/255, swapRB=True))
        output = model.forward()[0]
        if output.ndim != 2 or 5 not in output.shape:
            raise ValueError("Expected a single-class YOLOv8 ONNX export without NMS")
        if output.shape[0] == 5:
            output = output.T
        for cx, cy, bw, bh, score in output[output[:, 4] >= confidence]:
            x0, x1 = [max(0, min(w, round((x-pad_x)/scale))) for x in (cx-bw/2, cx+bw/2)]
            y0, y1 = [max(0, min(h, round((y-pad_y)/scale))) for y in (cy-bh/2, cy+bh/2)]
            if x1-x0 < 4 or y1-y0 < 4:
                continue
            sx, sy = (x1-x0)//4, (y1-y0)//4
            center = tile[y0+sy:y1-sy, x0+sx:x1-sx]
            pixels = cv.cvtColor(center, cv.COLOR_BGR2HSV).reshape(-1, 3)
            x0, y0, x1, y1 = x0+dx, y0+dy, x1+dx, y1+dy
            yield {
                "center": {"x": (x0+x1)/2, "y": (y0+y1)/2}, "bbox": [x0, y0, x1, y1],
                "outline": [[x0, y0], [x1, y0], [x1, y1], [x0, y1]],
                "color": color_name(pixels), "conf": round(float(score), 4),
                "shape": "unknown", "shapeScore": 0,
            }


def analyze(raw, photo, proposals=None, *, count=2, threshold=20, nms=.25,
            detector=None, confidence=.25, side=2560):
    if count not in (1, 2, 3, 4) or not (0 < threshold < 255 and 0 < nms < 1):
        raise ValueError("Invalid tiles, contrast or NMS setting")
    sha = hashlib.sha256(raw).hexdigest()
    image = decode(raw)
    h, w = image.shape[:2]
    if min(w, h) < 64:
        raise ValueError("Image is too small")
    size = {"w": w, "h": h}
    holds = []
    if detector:
        if proposals is not None or not (0 < confidence < 1 and 32 <= side <= 2560):
            raise ValueError("Invalid detector settings")
        predicted = model_holds(image, detector, count, confidence, side)
        for hold in sorted(predicted, key=lambda item: -item["conf"]):
            if not any(overlaps(hold["bbox"], other["bbox"], nms) for other in holds):
                holds.append({"id": f"D{len(holds)+1:03d}", **hold})
    if proposals is not None:
        if proposals["sha256"] != sha or proposals["imageSize"] != size:
            raise ValueError("Detector proposals belong to another photo")
        holds = list(proposals["holds"])
    initial = len(holds)
    candidates = sorted(local_holds(image, count, threshold),
                        key=lambda hold: (-hold["conf"], hold["bbox"]))
    for candidate in candidates:
        if any(overlaps(candidate["bbox"], hold["bbox"], nms) for hold in holds):
            continue
        holds.append({"id": f"CV{len(holds)-initial+1:03d}", **candidate})
    return {
        "photo": photo, "sha256": sha, "imageSize": size,
        "provenance": {"initial": initial, "supplemental": len(holds) - initial,
                       "tiles": count, "contrast": threshold, "nms": nms},
        "holds": holds,
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("photo", type=Path)
    source = parser.add_mutually_exclusive_group()
    source.add_argument("--proposals", type=Path, help="Existing detector JSON for this photo")
    source.add_argument("--detector", type=Path, help="Local single-class YOLOv8 ONNX file")
    source.add_argument("--from-photo", action="store_true", help="Ignore existing detector proposals")
    parser.add_argument("--confidence", type=float, default=.25)
    parser.add_argument("--side", type=int, default=2560, help="Detector input resolution")
    parser.add_argument("--tiles", type=int, default=2, choices=range(1, 5))
    parser.add_argument("--contrast", type=float, default=20)
    parser.add_argument("--nms", type=float, default=.25)
    parser.add_argument("--output", type=Path)
    args = parser.parse_args()
    default = args.photo.with_suffix(".detected.json")
    path = args.proposals or (default if default.exists() and not (args.from_photo or args.detector) else None)
    proposals = json.loads(path.read_text(encoding="utf-8")) if path else None
    output = args.output or args.photo.with_suffix(".refined.json" if path else ".auto.json")
    if output.resolve() in {p.resolve() for p in (path, default, args.photo, args.detector) if p}:
        parser.error("Choose a different output file from the input files")
    report = analyze(args.photo.read_bytes(), args.photo.name, proposals,
                     count=args.tiles, threshold=args.contrast, nms=args.nms,
                     detector=args.detector, confidence=args.confidence, side=args.side)
    output.write_text(json.dumps(report, separators=(",", ":")) + "\n", encoding="utf-8")
    print(output.name, len(report["holds"]), "holds", report["provenance"])


if __name__ == "__main__":
    main()
