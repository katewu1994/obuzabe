"""Photo-only inference. All geometry here is in upright image pixels."""
import hashlib
import json
from pathlib import Path
import sys

import cv2 as cv
import numpy as np
import onnxruntime as ort
from PIL import Image

from .analyze import color_name, decode
from .fetch import CACHE, CRUX_SHA256, SHA256
from .shape import SHAPE_MODEL, SHAPE_SHA256, classify

HOLDS = Path(__file__).with_name('models') / 'holds.onnx'
HOLDS_SHA256 = '55e5544ca436bcfd4539f36dfd2a78e653fc2d98a58e27f7af249075efc09f53'
CRUX = CACHE / 'crux.onnx'
FREECLIMBS = CACHE / 'freeclimbs.onnx'
GAMMA = np.rint((np.arange(256) / 255) ** .6 * 255).astype(np.uint8)
MAX_HOLDS = 500
PROFILES = {
    'full': ('original', 'bright', 'crux', 'freeclimbs'),
    'balanced': ('original', 'bright', 'crux'),
    'compact': ('original', 'bright'),
}


def resolve_profile(profile):
    if profile == 'auto':
        return 'balanced' if CRUX.is_file() else 'compact'
    if profile != 'opencv' and profile not in PROFILES:
        raise RuntimeError('Unknown VISION_PROFILE')
    return profile


def session(path, expected_hash):
    with path.open('rb') as stream:
        if hashlib.file_digest(stream, 'sha256').hexdigest() != expected_hash:
            raise RuntimeError(f'Invalid model checksum: {path.name}')
    opts = ort.SessionOptions()
    opts.intra_op_num_threads = 4
    opts.add_session_config_entry('session.intra_op.allow_spinning', '0')
    opts.enable_cpu_mem_arena = False
    opts.enable_mem_pattern = False
    return ort.InferenceSession(str(path), sess_options=opts, providers=['CPUExecutionProvider'])


def detect_boxes(model, image, size, brighten=False):
    """Letterbox the content at a chosen scale within the export's fixed input."""
    h, w = image.shape[:2]
    spec = model.get_inputs()[0]
    side = spec.shape[-1]
    scale = size / max(w, h)
    rw, rh = max(1, round(w * scale)), max(1, round(h * scale))
    resized = cv.resize(image, (rw, rh))
    x, y = (side-rw)//2, (side-rh)//2
    frame = np.full((side, side, 3), 114, np.uint8)
    frame[y:y+rh, x:x+rw] = cv.LUT(resized, GAMMA) if brighten else resized
    blob = cv.dnn.blobFromImage(frame, scalefactor=1/255, swapRB=True)
    output = model.run(None, {spec.name: blob})[0][0].T
    confidence = output[:, 4:].max(axis=1)
    keep = confidence >= .03
    boxes = output[keep, :4].copy()
    scores = confidence[keep]
    boxes[:, :2] -= boxes[:, 2:] * .5
    indices = cv.dnn.NMSBoxes(boxes.tolist(), scores.tolist(), .03, .55, top_k=8000)[:MAX_HOLDS]
    indices = np.asarray(indices, dtype=np.intp)
    boxes = boxes[indices]
    boxes[:, 2:] += boxes[:, :2]
    boxes -= [x, y, x, y]
    boxes /= [rw/w, rh/h, rw/w, rh/h]
    boxes[:, ::2] = boxes[:, ::2].clip(0, w)
    boxes[:, 1::2] = boxes[:, 1::2].clip(0, h)
    valid = (boxes[:, 2:] - boxes[:, :2]).min(axis=1) >= 3
    return np.column_stack((boxes, scores[indices]))[valid]


def instances(image):
    """The CRUX export takes unnormalized BGR CHW and emits ROI-local masks."""
    h, w = image.shape[:2]
    scale = 1152 / max(h, w)
    rw, rh = max(1, round(w*scale)), max(1, round(h*scale))
    frame = cv.resize(image, (rw, rh)).transpose(2, 0, 1).astype(np.float32)
    boxes, _, masks, scores, _ = session(CRUX, CRUX_SHA256).run(None, {'image': frame})
    boxes /= [rw/w, rh/h, rw/w, rh/h]
    # Mask R-CNN already filters scores below .5. Put the remaining votes
    # on a comparable scale, without treating them as calibrated probabilities.
    boxes = np.clip(boxes, 0, [w, h, w, h])
    valid = np.flatnonzero((boxes[:, 2:] - boxes[:, :2]).min(axis=1) >= 3)[:MAX_HOLDS]
    return np.column_stack((boxes, 1.6 * (scores - .5)))[valid], masks[valid, 0]


def overlaps(first, second):
    a, b = first[:, None, :4], second[None, :, :4]
    shared = (np.minimum(a[..., 2:], b[..., 2:]) - np.maximum(a[..., :2], b[..., :2])).clip(0).prod(2)
    area = (a[..., 2:] - a[..., :2]).prod(2) + (b[..., 2:] - b[..., :2]).prod(2)
    return shared / np.maximum(area - shared, 1e-6)


def fuse(views, image_area):
    """Count each view once. Nested holds can coexist with a large volume."""
    proposals = np.concatenate(views)
    if not len(proposals):
        return proposals
    boxes = proposals[:, :4].copy()
    boxes[:, 2:] -= boxes[:, :2]
    scores = proposals[:, 4]
    seeds = cv.dnn.NMSBoxes(boxes.tolist(), scores.tolist(), .03, .46)[:MAX_HOLDS]
    if not len(seeds):
        return proposals[:0]
    overlap = overlaps(proposals[seeds], proposals)
    groups = (overlap >= .46) & (np.arange(len(seeds))[:, None] == overlap.argmax(axis=0))
    source = np.repeat(np.arange(len(views)), list(map(len, views)))
    votes = np.column_stack([(groups[:, source == i] * scores[source == i]).max(axis=1, initial=0)
                             for i in range(len(views))])
    score = (votes.max(axis=1) + votes.mean(axis=1)) / 2
    weights = groups * scores**2
    fused = weights @ proposals[:, :4] / weights.sum(axis=1, keepdims=True)
    # Large volumes often have little support from the small-hold detector.
    # Give them a modest discount without admitting low-score specks.
    fraction = np.sqrt((fused[:, 2:] - fused[:, :2]).prod(axis=1) / image_area)
    threshold = .525 - .1 * np.clip(np.log(fraction / .03) / 2, 0, 1)
    selected = np.flatnonzero(score >= threshold)
    selected = selected[np.argsort(-score[selected], kind='stable')]
    return np.column_stack((fused, score))[selected]


def contour(mask, box):
    """Map a bounded local mask back to the original (possibly very large) photo."""
    parts, _ = cv.findContours(mask, cv.RETR_EXTERNAL, cv.CHAIN_APPROX_SIMPLE)
    if not parts:
        return None
    largest = max(parts, key=cv.contourArea)
    poly = cv.approxPolyDP(largest, .7, True).reshape(-1, 2)
    if len(poly) < 3:
        return None
    return box[:2] + (poly + .5) / mask.shape[::-1] * (box[2:] - box[:2])


def local_outline(image, box):
    """GrabCut for boxes with no usable model mask, using a small centre seed."""
    h, w = image.shape[:2]
    x, y, r, b = np.rint(box).astype(int)
    dx, dy = round(.2*(r-x)), round(.2*(b-y))
    crop = np.array([max(0, x-dx), max(0, y-dy), min(w, r+dx), min(h, b+dy)])
    left, top, right, bottom = crop
    scale = min(1., 88 / max(1, r-x, b-y))
    cw, ch = max(6, round((right-left)*scale)), max(6, round((bottom-top)*scale))
    crop_image = cv.resize(image[top:bottom, left:right], (cw, ch))
    sx, sy = cw / (right-left), ch / (bottom-top)
    l, t, u, v = round((x-left)*sx), round((y-top)*sy), round((r-left)*sx), round((b-top)*sy)
    if u <= l or v <= t:
        return None
    yy, xx = np.ogrid[:ch, :cw]
    radius = ((2*xx+1-l-u)/(u-l))**2 + ((2*yy+1-t-v)/(v-t))**2
    mask = np.zeros((ch, cw), np.uint8)
    mask[t:v, l:u] = cv.GC_PR_BGD
    mask[radius < 1] = cv.GC_PR_FGD
    mask[radius < .12] = cv.GC_FGD
    fg = cv.countNonZero(mask % 2)
    if min(fg, mask.size-fg) < 5:
        return None
    cv.setRNGSeed(13)
    cv.grabCut(crop_image, mask, None, None, None, 2, cv.GC_INIT_WITH_MASK)
    poly = contour(mask % 2, crop)
    if poly is None or cv.contourArea(poly.astype(np.float32)) < .15*(r-x)*(b-y):
        return None
    return poly


def pigment(image, box, outline):
    x, y, r, b = np.rint(box).astype(int)
    width, height = min(96, r-x), min(96, b-y)
    roi = cv.resize(image[y:b, x:r], (width, height))
    points = np.rint((outline - [x, y]) * [width/(r-x), height/(b-y)]).astype(np.int32)
    mask = cv.fillPoly(np.zeros((height, width), np.uint8), [points], 1)
    inside = cv.erode(mask, None)
    hsv = cv.cvtColor(roi, cv.COLOR_BGR2HSV)
    pixels = hsv[(inside if inside.any() else mask).astype(bool)]
    if not len(pixels):
        return 'grey'
    # Unwrap reds straddling the HSV seam before taking the median.
    pixels = pixels.astype(np.int16)
    pixels[pixels[:, 0] >= 170, 0] -= 180
    return color_name(pixels)


def predict(image, profile):
    # Offline benchmarks can pass a subset. Production uses a named profile.
    views = PROFILES[profile] if isinstance(profile, str) else profile
    h, w = image.shape[:2]
    proposals = []
    regions = None
    if 'original' in views or 'bright' in views:
        model = session(HOLDS, HOLDS_SHA256)
        if 'original' in views:
            proposals.append(detect_boxes(model, image, 1024))
        if 'bright' in views:
            proposals.append(detect_boxes(model, image, 1536, brighten=True))
    if 'crux' in views:
        regions, masks = instances(image)
        proposals.append(regions)
    if 'freeclimbs' in views:
        proposals.append(detect_boxes(session(FREECLIMBS, SHA256), image, 1536))
    boxes = fuse(proposals, h*w)
    holds = []
    for item in boxes:
        box = np.clip(item[:4], 0, [w, h, w, h])
        if min(box[2:] - box[:2]) < 3:
            continue
        outline = None
        if regions is not None and len(regions):
            similarity = overlaps(item[None], regions)[0]
            j = similarity.argmax()
            if similarity[j] >= .48:
                mask = cv.resize(masks[j], (96, 96))
                outline = contour((mask >= .25).astype(np.uint8), .65 * regions[j, :4] + .35 * box)
        source = 'mask-rcnn'
        if outline is None:
            outline, source = local_outline(image, box), 'grabcut'
        if outline is None:
            x, y, r, b = box
            outline, source = np.array([[x,y], [r,y], [r,b], [x,b]]), 'box'
        outline = np.clip(outline, [0, 0], [w, h])
        x, y, r, b = box.tolist()
        holds.append(dict(id=f'D{len(holds)+1:03d}', center={'x': (x+r)/2, 'y': (y+b)/2},
                          bbox=box.tolist(), outline=outline.round(2).tolist(), outlineSource=source,
                          shape='unknown', color=pigment(image, box, outline), conf=round(float(item[4]), 4)))
    if holds:
        classify(session(SHAPE_MODEL, SHAPE_SHA256), image, holds)
    return dict(imageSize={'w': w, 'h': h}, holds=holds)


if __name__ == '__main__':
    raw = sys.stdin.buffer.read(8 * 1024 * 1024 + 1)
    try:
        photo = decode(raw)
        if min(photo.shape[:2]) < 64 or len(raw) > 8 * 1024 * 1024:
            raise ValueError('Invalid size')
    except (OSError, ValueError, Image.DecompressionBombError):
        sys.exit(2)
    args = sys.argv[1:]
    result = predict(photo, args[0] if len(args) == 1 and args[0] in PROFILES else args)
    result['sha256'] = hashlib.sha256(raw).hexdigest()
    json.dump(result, sys.stdout)
