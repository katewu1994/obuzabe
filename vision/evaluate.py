"""Offline evaluation against the checked wall, with separate route scopes."""
import argparse
import hashlib
import json
from pathlib import Path

DATA = Path(__file__).resolve().parents[1] / "data"
DEFAULT_DETECTIONS = DATA / "wall/wall.refined.json"


def load(path):
    return json.loads((DATA / path).read_text(encoding="utf-8"))


def pixel_box(hold, wall):
    scale = wall["pxPerCm"]
    x = wall["originPx"]["x"] + hold["center"]["x"] * scale
    y = wall["originPx"]["y"] - hold["center"]["y"] * scale
    dx, dy = hold["w"] * scale / 2, hold["h"] * scale / 2
    return (x - dx, y - dy, x + dx, y + dy)


def iou(a, b):
    def area(box):
        return (box[2] - box[0]) * (box[3] - box[1])
    intersection = max(0, min(a[2], b[2]) - max(a[0], b[0])) * max(0, min(a[3], b[3]) - max(a[1], b[1]))
    return intersection / (area(a) + area(b) - intersection)


def evaluate(detections=DEFAULT_DETECTIONS):
    wall = load("truth/wall.json")
    detected = json.loads(Path(detections).read_text(encoding="utf-8"))
    sha = hashlib.sha256((DATA / "wall/wall.jpg").read_bytes()).hexdigest()
    if wall["sha256"] != sha or detected["sha256"] != sha:
        raise ValueError("The wall and detections must come from the same photo")
    truth, boxes = wall["holds"], detected["holds"]
    # One-to-one matches in descending IoU order, independent of detector IDs.
    pairs = [(iou(pixel_box(h, wall), d["bbox"]), i, j)
             for i, h in enumerate(truth) for j, d in enumerate(boxes)]
    matches, used = {}, set()
    for score, i, j in sorted(pairs, reverse=True):
        if score < 0.5:
            break
        if i not in matches and j not in used:
            matches[i] = boxes[j]
            used.add(j)
    colors = {truth[i]["id"] for i, d in matches.items() if truth[i]["color"] == d["color"]}
    shapes = [(truth[i]["shape"], d["shape"]) for i, d in matches.items() if d["shape"] != "unknown"]
    routes = {path.stem: load(path)["holds"] for path in sorted((DATA / "routes").glob("*.json"))}
    demo = {h["sourceId"] for name in ("coral", "slate") for h in routes[name]}
    registered = {h["sourceId"]: h["id"] for holds in routes.values() for h in holds}
    missing = [name for key, name in registered.items() if key not in colors]
    metrics = [
        ("Recall", len(matches), len(truth), .95),
        ("Precision", len(matches), len(boxes), .90),
        ("Color", len(colors), len(matches), .95),
        ("Shape accuracy", sum(a == b for a, b in shapes), len(shapes), .80),
        ("Shape coverage", len(shapes), len(matches), .60),
        ("Demo coverage", len(demo & colors), len(demo), 1),
        ("All routes", len(registered) - len(missing), len(registered), 1),
    ]
    ok = True
    for name, n, total, goal in metrics:
        value = n / total if total else 0
        ok &= value >= goal
        print(f"{name:16} {n:3}/{total:3}  {value:6.1%}  target {goal:.0%}  {'PASS' if value >= goal else 'FAIL'}")
    if missing:
        print("Check detection or color for", ", ".join(missing))
    return ok


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--detections", type=Path, default=DEFAULT_DETECTIONS)
    raise SystemExit(0 if evaluate(parser.parse_args().detections) else 1)
