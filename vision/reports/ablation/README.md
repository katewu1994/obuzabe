# Hold detection ablation study

On 2026-12-15 we ran CPU inference sequentially on one Apple Silicon Mac. Each experiment started a fresh Python 3.12.16 process and used the same original gym JPEGs for that split. The client submitted each file as multipart data to FastAPI’s `POST /analyze`. Tables link to per-photo results. See the [benchmark notes](../README.md) for dataset revisions, licenses and annotation limits.

## Results and deployment choice

With CRUX installed, `auto` selects `balanced`. It runs two YOLO26n passes and one Mask R-CNN pass, skipping FreeClimbs YOLOv8n. Required weights shrink from 98.03 MiB to 84.97 MiB, a 13.3% reduction. Existing FreeClimbs files stay on disk but remain unused by default. For new deployments run `python -m vision.fetch crux`. To restore all four passes, run `python -m vision.fetch model` and set `VISION_PROFILE=full`.

### Detection and segmentation

The 50 ClimbInst test photos contain 3,433 annotations. The first row runs all four passes. Each subsequent row removes one pass independently. The last row uses the production `auto` selection path.

| Configuration | Box precision | Box recall | Box F1 | Mask F1@50 | Mask F1@75 | P50 / P95 (ms) | Peak MiB |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| [All four passes](full-test.json) | 92.81% | 94.38% | 93.59% | 93.10% | 89.37% | 1775 / 1983 | 3320 |
| [Without original YOLO26n](without-original-test.json) | 92.69% | 93.42% | 93.05% | 92.64% | 89.19% | 1650 / 1859 | 3382 |
| [Without brightened YOLO26n](without-bright-test.json) | 92.64% | 93.13% | 92.88% | 92.50% | 89.28% | 1646 / 1851 | 3397 |
| [Without Mask R-CNN](without-crux-test.json) | 93.44% | 92.89% | 93.16% | 88.26% | 67.95% | 1193 / 1538 | 2130 |
| [Without FreeClimbs](balanced-test.json) | 92.83% | 94.32% | 93.57% | 93.02% | 89.24% | 1350 / 1549 | 2808 |

Balanced ran faster on all 50 photos. Median latency fell by 23.9%, P95 latency by 21.9% and peak worker memory by 15.4%. Cumulative worker CPU time fell from 376.05 to 308.25 seconds. Actual charges depend on pricing and concurrency. We did not measure cloud bills. These savings apply to deployments switching from `full`. Installations without CRUX continue to use `compact`.

Box matches fell from 3,240 to 3,238 and mask matches at IoU 0.75 fell from 3,094 to 3,088. Balanced missed 195 annotations and produced 250 unmatched predictions. Recall fell 0.68 percentage points short of the sample wall target of 95%. Box F1 increased on 16 photos, held steady on 13 and decreased on 21. The largest drop was on `comp1.jpg`. Both profiles matched 10 of 12 labels, but balanced added 3 unmatched predictions.

### Grip classification

A separate test set of 15 photos contains 1,433 labels. Changing the detection boxes changes both the image crops and the geometry passed to the same classifier.

| Configuration | Box F1 | Coverage | Accuracy among classified holds | Correct detections and types | P50 / P95 (ms) | Peak MiB |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| [All four passes](full-types-test.json) | 82.06% | 77.10% | 94.02% | 975 at 68.04% | 2005 / 2363 | 3229 |
| [Without original YOLO26n](without-original-types-test.json) | 81.13% | 77.64% | 94.07% | 983 at 68.60% | 1963 / 2222 | 3204 |
| [Without brightened YOLO26n](without-bright-types-test.json) | 82.43% | 77.85% | 94.60% | 981 at 68.46% | 1920 / 2260 | 3229 |
| [Without Mask R-CNN](without-crux-types-test.json) | 82.83% | 76.52% | 93.81% | 954 at 66.57% | 1944 / 2480 | 2217 |
| [Without FreeClimbs](balanced-types-test.json) | 81.06% | 76.49% | 94.29% | 957 at 66.78% | 1597 / 1947 | 2572 |

Balanced matched 1,327 boxes and classified 1,015 of them. It correctly located and classified 18 fewer holds than full, lowering end-to-end accuracy by 1.26 percentage points. On this split, precision of 72.08% and recall of 92.60% both fell below the sample wall targets. All unmatched predictions counted as false positives, including those in wide shots with incomplete background annotations.

## Profile selection on the validation set

We used a fixed subset of 30 ClimbInst validation images with 1,411 labels. First we removed one pass at a time, then compared three two-pass combinations. Finally we tested a smaller segmentation input separately. We selected `balanced` from these results before running the test sets and kept `full` for comparison.

| Configuration | Box precision | Box recall | Box F1 | Mask F1@50 | Mask F1@75 | P50 / P95 (ms) | Peak MiB |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| [All four passes](full-validation.json) | 93.02% | 90.64% | 91.82% | 90.24% | 83.78% | 1765 / 1958 | 3046 |
| [Without original YOLO26n](without-original-validation.json) | 92.75% | 89.79% | 91.25% | 89.95% | 83.11% | 1678 / 1862 | 3013 |
| [Without brightened YOLO26n](without-bright-validation.json) | 92.74% | 88.73% | 90.69% | 89.61% | 83.23% | 1660 / 1776 | 3020 |
| [Without Mask R-CNN](without-crux-validation.json) | 93.22% | 89.58% | 91.36% | 79.51% | 56.88% | 1136 / 1677 | 2138 |
| [Without FreeClimbs](without-freeclimbs-validation.json) | 91.48% | 90.50% | 90.99% | 89.99% | 82.94% | 1336 / 1452 | 2324 |
| [Brightened view and segmentation only](without-original-freeclimbs-validation.json) | 90.86% | 90.15% | 90.50% | 89.51% | 82.32% | 1259 / 1365 | 2270 |
| [Original view and segmentation only](without-bright-freeclimbs-validation.json) | 91.44% | 89.30% | 90.35% | 89.49% | 82.75% | 1233 / 1349 | 2271 |
| [Both YOLO26n views only](compact-validation.json) | 91.51% | 88.59% | 90.03% | 78.00% | 56.32% | 732 / 1200 | 899 |
| [Without FreeClimbs, segmentation at 960 pixels](960-validation.json) | 91.55% | 89.87% | 90.70% | 89.56% | 82.12% | 1192 / 1332 | 2041 |

Both YOLO26n passes share weights. Removing either saved only 87–105 ms, and removing the brightened view cost 27 box matches. Dropping Mask R-CNN left only GrabCut and fallback rectangles, causing the largest loss in mask quality. Dropping FreeClimbs saved 429 ms and 722 MiB while keeping both box F1 and mask F1 at IoU 0.75 within one percentage point of the baseline. Removing another YOLO pass or shrinking the segmentation input cost more accuracy. We kept the original view at 1024 pixels, the brightened view at 1536 and segmentation at 1152.

## Measurement method

- Each configuration ran once per photo, sequentially, with a new worker for each request. Timing includes multipart handling, decoding, startup, model verification and loading, inference, outlines, color sampling, classification and JSON parsing. It excludes Next.js, external networks and scoring against annotations. Each table gives the median and 95th percentile per photo. Results vary with hardware and load.
- Python’s `getrusage(RUSAGE_CHILDREN)` reports the largest peak RSS among the completed inference workers in each run. We convert bytes on macOS and KiB on Linux to MiB. The parent service, Next.js and concurrent replicas need additional memory. Model size counts each required ONNX file once, including the classifier.
- Each ablation skips the selected pass and any weights no longer needed. The fusion mean uses only enabled passes. An enabled pass that misses a hold contributes zero. Other preprocessing, fusion thresholds, the classifier and its 0.80 threshold remain fixed. Removing CRUX drops both its proposed boxes and its masks.
- We matched boxes and masks separately in descending IoU order with one-to-one assignment. Boxes use 0.50 IoU and masks use 0.50 and 0.75. F1 uses counts summed across instances. Classification coverage uses matched boxes as the denominator, conditional accuracy uses classified matches, and end-to-end accuracy uses all labels. Per-photo records include image hashes and label counts.

## Reproduction

Complete the [local setup](../../README.md) and run these commands from the repository root in order. Each benchmark uses a fresh parent process so the previous run’s memory peak cannot carry over.

```sh
source .venv/bin/activate
python -m vision.fetch model
python -m vision.fetch validation
python -m vision.fetch test
python -m vision.fetch types
out=data/cache/ablation
mkdir -p "$out"
for split in validation test types-test; do
  VISION_PROFILE=full python -m vision.benchmark "$split" --output "$out/full-$split.json"
  for view in original bright crux; do
    python -m vision.benchmark "$split" --omit "$view" --output "$out/without-$view-$split.json"
  done
done
python -m vision.benchmark validation --omit freeclimbs --output "$out/without-freeclimbs-validation.json"
for split in test types-test; do
  VISION_PROFILE=auto python -m vision.benchmark "$split" --output "$out/balanced-$split.json"
done
VISION_PROFILE=compact python -m vision.benchmark validation --output "$out/compact-validation.json"
for view in original bright; do
  python -m vision.benchmark validation --omit "$view" freeclimbs --output "$out/without-$view-freeclimbs-validation.json"
done
```

For the separate 960-pixel experiment we temporarily changed the long edge in `instances()` in `vision/detector.py` from 1152 to 960 and ran `balanced` on the validation set. The production service omits this experimental setting. The `--omit` flag is available only for offline benchmarking. Upload requests cannot select a combination of models.
