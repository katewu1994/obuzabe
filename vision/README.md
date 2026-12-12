# Reproduce the wall report

Use Python 3.11 for generation and tests. The report itself only needs the
Python standard library. Run these commands from the repository root.

```sh
python3.11 -m venv .venv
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

## Other photos and optional models

Use `--from-photo` for a pure OpenCV pass or `--proposals file.json` for a
compatible detector export. With `--detector local.onnx --side 1280` OpenCV
loads a trusted local single-class YOLOv8 ONNX export. It expects raw pixel
`cx, cy, w, h, score` predictions, batch size one, and no built-in NMS.
The adapter uses the whole image and its tiles, with rectangular outlines
for model proposals. Set `--confidence` to control the score threshold.
The two modes without saved proposals write `*.auto.json`. The detector
adapter has a mocked tensor test. A real ONNX model is not bundled or tested.

The original detector, SAM masks and six-class classifier cannot be
reconstructed from these saved proposals. The sample report relies on the
initial export for shape accuracy. Both modes that start from the photo
alone leave every shape unknown and cannot meet the shape coverage target.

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
