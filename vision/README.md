# Recognize holds on a gym photo

The Python upload service runs detection, segmentation, color sampling and
grip classification locally. Set up from the repository root with Python
3.12 and the project's installed Node dependencies.

```sh
python3.12 -m venv .venv
.venv/bin/python -m pip install -r requirements.txt -r vision/requirements.txt
.venv/bin/python -m vision.fetch crux
pnpm dev:vision
```

The last command runs Next.js with the authenticated local Python service
on loopback. The browser still posts to `/api/vision`. On a cache miss Next
sends the photo once to `/analyze`. The sample SHA-256 still selects the
human-checked wall. Plain `pnpm dev` keeps the previous offline defaults.
For a standalone service use the [upload adapter](#local-upload-preview).

### Inference profiles

| `VISION_PROFILE` | Behavior |
| --- | --- |
| `auto` (default) | Balanced if the CRUX file is present, compact otherwise |
| `balanced` | Two YOLO26n views and CRUX Mask R-CNN |
| `full` | All three balanced detections plus FreeClimbs YOLOv8n |
| `compact` | Two bundled YOLO26n views and local GrabCut contours |
| `opencv` | Previous contrast-only baseline with unknown grip types |

The recommended setup adds only CRUX (74.5 MB) in the ignored `data/cache`
directory. Even with both optional models installed, auto skips FreeClimbs.
Use `VISION_PROFILE=balanced pnpm dev:vision` to require segmentation, or
run `.venv/bin/python -m vision.fetch model` and `VISION_PROFILE=full pnpm dev:vision`
to restore the four-pass baseline. Missing or corrupt required weights surface
as service errors. Deployments without the cache use the bundled compact
profile. See the [ablation measurements](reports/ablation/README.md) and
[model credits and training](models/README.md).
The server does no online model loading. Each model request runs in a
short-lived child with an eight-second timeout to release native tensor
buffers between photos. A busy worker responds with 429 and Retry-After.

### From pixels to a preview

1. Decode the upright photo. Process the long edge at 1024 and 1536 pixels
   with an exposure lift on the larger view. CRUX sees a 1152-pixel long edge.
   Only full runs the additional 2560-square FreeClimbs input.
   Retain independent candidates, including holds
   mounted on volumes.
2. Cluster overlapping boxes, weighting coordinates by squared confidence.
   Average the best vote and mean vote across views. The score is a ranking
   heuristic. Give large volumes a modest threshold discount.
3. Project each matched Mask R-CNN mask into the photo. Otherwise estimate a
   local GrabCut boundary. A failed contour falls back to a box. Sample the
   eroded interior to reduce wall and edge contamination.
4. Classify crops in batches of 32. Scores under 0.80 produce `unknown`.
   Check the [benchmark and limitations](reports/README.md) before relying
   on the labels. An apparent shape is insufficient evidence of grip depth,
   load direction or whether a hold is foot-only.
5. Return the actual profile in `detector`, with `detectionScore`, `shapeScore`
   and `outlineSource` per hold. Convert top-left image coordinates to
   bottom-left preview coordinates. Uncalibrated uploads never become
   registered routes or planner contacts automatically.

## Reproduce the original sample wall report

Use Python 3.12 for generation and tests. The report itself only needs the
Python standard library. Run these commands from the repository root.

```sh
python3.12 -m venv .venv
.venv/bin/python -m pip install -r vision/requirements.txt
.venv/bin/python vision/analyze.py data/wall/wall.jpg
.venv/bin/python -m pytest -q vision
pnpm eval:vision
```

The sample analysis uses two inputs. The photo and the frozen detector
proposals in `data/wall/wall.detected.json` must have the same SHA-256 and
image dimensions. Existing outlines, colors and shape labels are preserved.
The automatic second pass estimates panel color in overlapping tiles with
a median filter, finds components using local Lab contrast, and suppresses
duplicate boxes and fragments. It estimates color from the eroded interior
of each component. New detections have shape `unknown`. Their confidence is
a contrast score used to order proposals during suppression.

The derived `data/wall/wall.refined.json` is reproducible without reading
annotations or routes. Run the evaluator with `--detections` to compare an
alternative output. The unmodified input is expected to fail the strict
recall and coverage thresholds.

```sh
python3 vision/evaluate.py --detections data/wall/wall.detected.json
.venv/bin/python vision/analyze.py data/wall/wall.jpg --tiles 2 --contrast 20 --nms .25 --output /tmp/obuzabe-trial.json
python3 vision/evaluate.py --detections /tmp/obuzabe-trial.json
```

On the checked sample the pass adds 11 proposals to the original 158.
One-to-one IoU matching finds 163 of the 168 reference holds, including C04.
The six remaining proposals have no reference match. The two demo routes
cover 25 of 25 holds and all six registered routes cover 70 of 70, including
color. Manual edit counts in the original wall refer to the initial review.
These measures apply to one photo. No independent validation set is included.

### Legacy analysis CLI

Use `--from-photo` for a pure OpenCV pass or `--proposals file.json` for a
compatible detector export. With `--detector data/cache/freeclimbs.onnx --side 2560 --tiles 1` OpenCV
loads a trusted local single-class YOLOv8 ONNX export. It expects raw pixel
`cx, cy, w, h, score` predictions, batch size one, and no built-in NMS.
The adapter uses the whole image and its tiles, with rectangular outlines
for model proposals. Set `--confidence` to control the score threshold.
The two modes without saved proposals write `*.auto.json`. Use an explicit `--side` for other fixed input sizes.
These CLI modes remain for reproducing the original report. They do not call
the new upload service and leave newly detected shapes unknown. The old
sample's saved SAM masks and shape labels are preserved. No sample labels
or cached detections enter the multi-photo benchmark.

## Local upload preview

```sh
.venv/bin/python -m uvicorn vision.server:app --host 127.0.0.1 --port 8000 --limit-concurrency 4
```

Set `VISION_SERVICE_URL=http://127.0.0.1:8000/analyze` on the Next.js server
and restart it. Cache misses send the original photo once to this endpoint.
Keep the service on loopback. It accepts a single multipart field `file` or
an image body, up to 8 MiB and 16 megapixels. It uses only the photo, performs
no network calls, and keeps no upload files. It does not read tape or assign
routes. The preview marks `calibrated=false` with an identity pixel scale so
the client can overlay detections. Physical measurements, route registration
and planning require separately checked calibration and annotations.
