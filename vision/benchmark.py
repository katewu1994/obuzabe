"""Score complete /analyze responses on ClimbInst. No route or sample cache."""
import argparse
from collections import Counter
import hashlib
import json
import os
from pathlib import Path
import platform
import sys
from time import perf_counter

import cv2 as cv
import numpy as np
from fastapi.testclient import TestClient

from .detector import CRUX, FREECLIMBS, HOLDS, PROFILES, SHAPE_MODEL
from .evaluate import iou
from .fetch import CACHE, DATASET, REV, SOURCE
from .server import app
from .shape import CLASSES
from .typed import photos as typed_photos


def polygon(points):
    contour = np.rint(points).astype(np.int32)
    x, y, w, h = cv.boundingRect(contour)
    mask = np.zeros((h, w), np.uint8)
    cv.fillPoly(mask, [contour], 1, offset=(-x, -y))
    return (x, y, x + w, y + h), mask, cv.countNonZero(mask)


def mask_iou(a, b):
    (x, y, u, v), mask, area = a
    (i, j, k, l), other, other_area = b
    x0, y0, x1, y1 = max(x, i), max(y, j), min(u, k), min(v, l)
    if x1 <= x0 or y1 <= y0:
        return 0.
    shared = cv.countNonZero(mask[y0-y:y1-y, x0-x:x1-x] & other[y0-j:y1-j, x0-i:x1-i])
    return shared / (area + other_area - shared)


def matches(truth, predicted, similarity, threshold=.5):
    pairs = [(similarity(a, b), i, j) for i, a in enumerate(truth) for j, b in enumerate(predicted)]
    used, taken = set(), set()
    for value, i, j in sorted(pairs, reverse=True):
        if value < threshold:
            break
        if i not in used and j not in taken:
            yield value, i, j
            used.add(i)
            taken.add(j)


def bounds(points):
    return [*np.min(points, axis=0), *np.max(points, axis=0)]


def score(reference, boxes, outlines):
    ref_boxes = [bounds(p) for p in reference]
    box_pairs = list(matches(ref_boxes, boxes, iou))
    masks = list(matches(list(map(polygon, reference)), list(map(polygon, outlines)), mask_iou))
    return dict(truth=len(reference), predicted=len(boxes), box50=len(box_pairs),
                mask50=len(masks), mask75=sum(v >= .75 for v, _, _ in masks),
                mask_iou_sum=sum(v for v, _, _ in masks))


def summarize(rows):
    totals = {key: sum(r[key] for r in rows) for key in
              ('truth', 'predicted', 'box50', 'mask50', 'mask75', 'mask_iou_sum')}
    gt, predicted = totals['truth'], totals['predicted']
    for metric in ('box50', 'mask50', 'mask75'):
        hits = totals[metric]
        totals[metric + '_precision'] = round(hits / max(predicted, 1), 5)
        totals[metric + '_recall'] = round(hits / gt, 5)
        totals[metric + '_f1'] = round(2 * hits / (gt + predicted), 5)
    totals['matched_mask_iou'] = round(totals.pop('mask_iou_sum') / max(1, totals['mask50']), 5)
    return totals


def samples(split):
    if split.startswith('types-'):
        for name, raw, boxes, labels in typed_photos(split.removeprefix('types-')):
            yield name, raw, (3000, 4000), boxes, labels
        return
    root = CACHE / 'gym' / split
    photos = sorted(root.glob('images/*.jpg'))
    if len(photos) != {'test': 50, 'validation': 30}[split]:
        raise ValueError(f'Run python -m vision.fetch {split} first')
    for path in photos:
        annotation = json.loads((root / 'annotations' / (path.stem + '.json')).read_text())
        size = (annotation['imageWidth'], annotation['imageHeight'])
        yield path.name, path.read_bytes(), size, [s['points'] for s in annotation['shapes']], None


def score_types(truth, labels, predicted, holds):
    pairs = list(matches(truth, predicted, iou))
    known = [(CLASSES[labels[i]], holds[j]['shape']) for _, i, j in pairs if holds[j]['shape'] != 'unknown']
    return dict(truth=len(truth), predicted=len(predicted), box50=len(pairs), classified=len(known),
                correct=sum(a == b for a, b in known),
                confusion=Counter(f'{a}/{b}' for a, b in known))


def summarize_types(rows):
    counts = {k: sum(row[k] for row in rows) for k in ('truth', 'predicted', 'box50', 'classified', 'correct')}
    hits, gt, predicted = counts['box50'], counts['truth'], counts['predicted']
    counts.update(box50_precision=round(hits / max(predicted, 1), 5), box50_recall=round(hits / gt, 5),
                  box50_f1=round(2 * hits / (gt + predicted), 5),
                  accuracy=round(counts['correct'] / max(counts['classified'], 1), 5),
                  coverage=round(counts['classified'] / max(hits, 1), 5),
                  end_to_end_recall=round(counts['correct'] / gt, 5),
                  confusion=sum((r['confusion'] for r in rows), Counter()))
    return counts


def run(split):
    typed = split.startswith('types-')
    rows = []
    sources = Counter()
    profiles = set()
    with TestClient(app) as client:
        for name, raw, (width, height), truth, labels in samples(split):
            sha = hashlib.sha256(raw).hexdigest()
            start = perf_counter()
            response = client.post('/analyze', files={'file': (name, raw, 'image/jpeg')})
            response.raise_for_status()
            preview = response.json()
            profiles.add(preview['detector'])
            ms = round(1000 * (perf_counter() - start))
            if preview['sha256'] != sha or (preview['wall']['widthCm'], preview['wall']['heightCm']) != (width, height):
                raise ValueError(f'Mismatched input for {name}')
            outlines, boxes = [], []
            for hold in preview['holds']:
                sources[hold['outlineSource']] += 1
                x, y = hold['center']['x'], height - hold['center']['y']
                w, h = hold['w'] / 2, hold['h'] / 2
                boxes.append([x-w, y-h, x+w, y+h])
                outlines.append([[p['x'], height - p['y']] for p in hold['outline']])
            result = score_types(truth, labels, boxes, preview['holds']) if typed else score(truth, boxes, outlines)
            print(name, result['truth'], result['predicted'], result['box50'], ms, flush=True)
            rows.append(dict(photo=name, sha256=sha, ms=ms, **result))
    if len(profiles) != 1 or len(set(r['sha256'] for r in rows)) != len(rows):
        raise ValueError('Mixed profiles or duplicate photos')
    total = summarize_types(rows) if typed else summarize(rows)
    if total['truth'] != {'validation': 1411, 'test': 3433, 'types-valid': 2086, 'types-test': 1433}[split]:
        raise ValueError('Incomplete annotations')
    total['ms_p50'], total['ms_p95'] = np.percentile([r['ms'] for r in rows], [50, 95]).round().astype(int).tolist()
    print(total)
    return dict(dataset=SOURCE if typed else DATASET, revision='3' if typed else REV,
                split=split, profile=profiles.pop(), sources=sources, totals=total, images=rows)


def omit_views(omitted):
    views = tuple(v for v in PROFILES['full'] if v not in omitted)
    if not views or len(views) + len(omitted) != len(PROFILES['full']):
        raise ValueError('Omit distinct views and keep at least one detector')
    return views


def resources(views):
    # The CLI benchmarks one configuration per fresh parent. CHILDREN includes
    # every exited inference worker, keeping the largest single RSS, not a sum.
    models = {'original': HOLDS, 'bright': HOLDS, 'crux': CRUX, 'freeclimbs': FREECLIMBS}
    paths = {models[name] for name in views} | {SHAPE_MODEL}
    result = dict(views=views, model_bytes=sum(p.stat().st_size for p in paths),
                  system=platform.system(), machine=platform.machine(), python=platform.python_version())
    if sys.platform in ('linux', 'darwin'):
        import resource
        usage = resource.getrusage(resource.RUSAGE_CHILDREN)
        result.update(worker_peak_bytes=usage.ru_maxrss * (1 if sys.platform == 'darwin' else 1024),
                      worker_cpu_seconds=round(usage.ru_utime + usage.ru_stime, 3))
    return result


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('split', choices=['validation', 'test', 'types-valid', 'types-test'])
    parser.add_argument('--output', type=Path, required=True)
    parser.add_argument('--omit', nargs='+', choices=PROFILES['full'],
                        help='Run the full pipeline minus these views, regardless of VISION_PROFILE')
    args = parser.parse_args()
    if args.omit:
        # Experimental combinations exist only inside this offline CLI.
        profile = 'without-' + '-'.join(args.omit)
        PROFILES[profile] = omit_views(args.omit)
        os.environ['VISION_PROFILE'] = profile
    report = run(args.split)
    if report['profile'] in PROFILES:
        report['resources'] = resources(PROFILES[report['profile']])
        print(report['resources'])
    args.output.write_text(json.dumps(report, indent=2) + '\n')
