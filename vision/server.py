"""Local preview adapter for VISION_SERVICE_URL. No uploads are persisted."""
from email import policy
from email.parser import BytesParser
import json
import logging
import os
from pathlib import Path
import subprocess
import sys
from threading import Lock

import numpy as np
from fastapi import FastAPI, HTTPException, Request
from PIL import Image
from starlette.concurrency import run_in_threadpool

from .analyze import analyze
from .detector import PROFILES, resolve_profile

app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None)
MAX_BYTES = 8 * 1024 * 1024
_inference = Lock()


async def image_bytes(request):
    kind = request.headers.get("content-type", "")
    multipart = kind.startswith("multipart/form-data")
    if not multipart and not kind.startswith("image/"):
        raise HTTPException(415, "image_required")
    body = bytearray()
    async for chunk in request.stream():
        if len(body) + len(chunk) > MAX_BYTES + 16384:
            raise HTTPException(413, "too_large")
        body.extend(chunk)
    raw = bytes(body)
    if multipart:
        # Accept the single multipart file sent by Next.js, without writing
        # the upload to a spooled file or forwarding the submitted filename.
        message = BytesParser(policy=policy.default).parsebytes(
            b"Content-Type: " + kind.encode("latin-1") + b"\r\n\r\n" + raw)
        parts = list(message.iter_parts())
        if len(parts) != 1 or parts[0].get_param("name", header="content-disposition") != "file":
            raise HTTPException(400, "file_required")
        raw = parts[0].get_payload(decode=True)
    if not raw:
        raise HTTPException(400, "file_required")
    if len(raw) > MAX_BYTES:
        raise HTTPException(413, "too_large")
    return raw


def infer(raw, profile):
    # Native tensor allocators can retain gigabytes between differently sized
    # photos. A short-lived child releases them and bounds the actual CPU work.
    # Only pipes carry the photo. Never pass a filename or service credentials.
    env = {k: os.environ[k] for k in ('PATH', 'SystemRoot', 'LANG', 'TMPDIR') if k in os.environ}
    job = subprocess.run(
        [sys.executable, '-m', 'vision.detector', *PROFILES[profile]], input=raw, stdout=subprocess.PIPE,
        timeout=8, cwd=Path(__file__).resolve().parents[1], env=env,
    )
    if job.returncode == 2:
        raise HTTPException(422, "invalid_image")
    job.check_returncode()
    return json.loads(job.stdout)


def preview(raw):
    # Bound peak memory per worker. Each full-size model has a large working set.
    if not _inference.acquire(blocking=False):
        raise HTTPException(429, "vision_busy", headers={"Retry-After": "2"})
    try:
        profile = resolve_profile(os.getenv("VISION_PROFILE", "auto"))
        result = analyze(raw, "preview") if profile == "opencv" else infer(raw, profile)
    finally:
        _inference.release()
    width, height = result["imageSize"].values()
    holds = []
    for item in result["holds"]:
        x0, y0, x1, y1 = item["bbox"]
        center = item["center"]
        outline = [{"x": x, "y": height - y} for x, y in item["outline"]]
        points = np.array([[p["x"], p["y"]] for p in outline])
        _, _, axes = np.linalg.svd(points - points.mean(axis=0), full_matrices=False)
        angle = np.degrees(np.arctan2(axes[0, 1], axes[0, 0])) % 180
        holds.append({
            "id": item["id"], "route": None, "routeHoldId": None, "color": item["color"],
            "shape": item["shape"], "manual": False, "pcaDeg": round(float(angle), 1),
            "center": {"x": center["x"], "y": height - center["y"]},
            "w": x1 - x0, "h": y1 - y0, "outline": outline,
            "detectionScore": item["conf"], "outlineSource": item.get("outlineSource", "contrast"),
            "shapeScore": item.get("shapeScore", 0),
        })
    # This preview is used only for pixel reprojection. The physical scale
    # and the location of the floor are unknown until human calibration.
    return {
        "photo": "preview", "sha256": result["sha256"], "calibrated": False, "detector": profile,
        "pxPerCm": 1, "originPx": {"x": 0, "y": height},
        "wall": {"widthCm": width, "heightCm": height},
        "stats": {"autoDetected": len(holds), "manualCorrections": 0}, "holds": holds,
    }


@app.post("/analyze")
async def analyze_upload(request: Request):
    raw = await image_bytes(request)
    try:
        return await run_in_threadpool(preview, raw)
    except HTTPException:
        raise
    except FileNotFoundError as error:
        logging.exception("Vision weights missing")
        raise HTTPException(503, "vision_unavailable") from error
    except (OSError, ValueError, Image.DecompressionBombError) as error:
        raise HTTPException(422, "invalid_image") from error
    except Exception as error:
        logging.exception("Vision inference unavailable")
        raise HTTPException(503, "vision_unavailable") from error
