# Benchmarks on real climbing gym photos

With CRUX installed, `auto` selects the three-pass `balanced` profile. See the [ablation study and deployment costs](ablation/README.md). Select `full` explicitly to run the original four-pass baseline.

We ran CPU inference on Apple Silicon with Python 3.12 on 2026-12-15. Each original JPEG went through FastAPI’s `POST /analyze` endpoint. We checked the SHA-256 digest, orientation and dimensions before mapping preview coordinates back to image pixels. The tests used no sample wall cache, manual corrections, routes or saved proposals. The four photo sets have no duplicate image hashes.

## Detection and segmentation

The official [ClimbVision / ClimbInst](https://huggingface.co/datasets/ClimbVision/ClimbInst) test set includes **50 indoor gym photos and 3,433 manually reviewed instances**. Holds and volumes share one label. For development we sorted the validation images by the SHA-256 digest of each relative path and took the first 30. We froze the detector settings before evaluating the complete test set. Some pretrained models and ClimbInst share upstream sources, so training overlap is possible. Each row links to the photo names, hashes, timings and per-image counts.

| Profile | Predictions | Box matches | Precision | Recall | Box F1 | Mask F1 @0.50 | Mask F1 @0.75 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| [Original OpenCV](opencv-test.json) | 1,143 | 843 | 73.8% | 24.6% | 36.8% | 37.8% | 27.7% |
| [Compact](compact-test.json) | 3,374 | 3,170 | 94.0% | 92.3% | 93.1% | 88.0% | 66.7% |
| [Balanced](ablation/balanced-test.json) | 3,488 | 3,238 | 92.8% | 94.3% | 93.6% | 93.0% | 89.2% |
| [Full](full-test.json) | 3,491 | 3,240 | 92.8% | 94.4% | 93.6% | 93.1% | 89.4% |

The full profile produced 251 unmatched boxes and missed 193 annotations. Mean per-photo box F1 was 93.6%. The lowest score was 86.2% on `quali_1.jpg`, with 76 annotations, 98 predictions and 75 matches. The sample wall targets are 90% precision and 95% recall. Precision met the target, while recall fell short by 0.6 percentage points. Some photos show the same wall from different angles, so the set covers fewer than 50 gyms.

We matched boxes and masks independently, assigning each pair once in descending order of intersection over union (IoU). Boxes use a 0.50 threshold. Mask scores use polygons filled at the original image resolution and thresholds of 0.50 and 0.75. Precision, recall and F1 use totals across all instances. Duplicate predictions count as false positives. The 3,223 masks matched at IoU ≥ 0.50 averaged 0.902 IoU. The full profile produced 3,233 model masks, 254 GrabCut outlines and 4 fallback rectangles.

### Development results

- The [original OpenCV pipeline](opencv-validation.json) matched 316 of 1,411 validation annotations. FreeClimbs rejected the original adapter’s 1280-pixel input. With a fixed 2560-pixel canvas, 1536-pixel effective long edge and 0.25 confidence threshold, FreeClimbs alone matched 1,116.
- After comparing two YOLO26 detectors we kept the smaller YOLO26n. We added two input scales, exposure adjustment, voting across models and a threshold adjustment for large volumes. The [full validation run](full-validation.json) matched 1,279 instances at 93.0% precision and 90.6% recall.
- With the same candidate boxes, GrabCut alone achieved 80.3% mask F1 at IoU 0.50. Adding Mask R-CNN brought this to 90.0%. Refining every model mask with GrabCut reduced F1 to 89.3%, so GrabCut runs only when the model lacks a usable outline.

## Grip classification

We used only dated JPEGs of real walls from `Final_Dataset` in [Diego Spaziani’s hold classification dataset v3](https://www.kaggle.com/datasets/diegospaziani/indoor-climbing-gym-hold-classification-dataset), excluding synthetic collages. The published split provided 129 training, 16 validation and 15 test images. Different views of the same wall may appear in training and testing. **Performance at new gyms remains unverified.** The labels cover crimps, jugs, pinches, pockets, slopers and volumes. They cannot validate foot-only use, load direction, color or route membership.

| Profile and split | Labels | Predictions | Box matches | Box precision | Box recall | Classified / Matched | Correct / Classified | Located and correct / All labels |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| [Full, validation](full-types-valid.json) | 2,086 | 2,193 | 1,834 | 83.6% | 87.9% | 1,374 / 1,834 (74.9%) | 1,285 / 1,374 (93.5%) | 61.6% |
| [Balanced, test](ablation/balanced-types-test.json) | 1,433 | 1,841 | 1,327 | 72.1% | 92.6% | 1,015 / 1,327 (76.5%) | 957 / 1,015 (94.3%) | 66.8% |
| [Full, test](full-types-test.json) | 1,433 | 1,845 | 1,345 | 72.9% | 93.9% | 1,037 / 1,345 (77.1%) | 975 / 1,037 (94.0%) | 68.0% |

Classification accuracy counts only boxes matched at IoU ≥ 0.50 with an assigned type. The full profile missed 88 holds, left 308 matches unknown and misclassified 62, including 36 mix-ups between crimps and jugs. Balanced missed 106 holds, left 312 unknown and misclassified 58. Both use a 0.80 threshold on uncalibrated scores. In a separate validation test using a 1,000-pixel long edge, fixed reference boxes and a 0.85 threshold, training with image-quality augmentation raised accuracy among classified holds from 86.0% to 95.1%. The table includes actual detection errors.

Both profiles missed the sample wall targets for precision and recall on the classification set. Two wide shots, `20250514_222548` and `20250514_222611`, have incomplete labels on the background and side walls. Together they contributed 306 unmatched predictions for full and 342 for balanced. We counted all unmatched predictions as false positives, yielding 500 for full and 514 for balanced. We kept all photos and left the annotations unchanged.

## Reproduction

Complete the [service setup](../README.md) first. Store photos and annotations in the local Git-ignored cache. ClimbInst uses [CC BY-NC-SA 4.0](https://huggingface.co/datasets/ClimbVision/ClimbInst/blob/main/LICENSE) for noncommercial use. The classification dataset uses [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/). Its archive is about 476 MB.

```sh
source .venv/bin/activate
python -m vision.fetch model
python -m vision.fetch validation
python -m vision.fetch test
python -m vision.fetch types
for split in validation test types-valid types-test; do
  VISION_PROFILE=full python -m vision.benchmark "$split" --output "data/cache/full-$split.json"
done
VISION_PROFILE=compact python -m vision.benchmark test --output data/cache/compact-test.json
for split in validation test; do
  VISION_PROFILE=opencv python -m vision.benchmark "$split" --output "data/cache/opencv-$split.json"
done
```

Timing covers the local client’s multipart upload through JSON parsing, including worker startup. It excludes external networks and Next.js. Across the 50 test photos the original full run had a median of 1.76 seconds and a P95 of 1.96 seconds. With a fresh worker per request, the main service peaked at about 136 MiB and the busiest worker at about 3.25 GiB. Hardware and image dimensions affect both figures.
