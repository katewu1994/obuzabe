# Model provenance

## Hold detector

`holds.onnx` is an AGPL-3.0 conversion of [samolego/yolo-holds](https://huggingface.co/samolego/yolo-holds/tree/d8783875ee4012c4c2813aa335abeb716cc53eb0)
using [Ultralytics YOLO26n](https://github.com/ultralytics/ultralytics/tree/v8.4.239).
See the repository [license](../../LICENSE). The original training sources listed
by the author include Blackcreed's Climbing Holds and Volumes. We exported the
dense detection head with a fixed 1536-pixel square input. Both numeric
categories contribute to detection and neither determines a grip type.

## Grip classifier

`shape.onnx` uses [Torchvision MobileNetV3 Small](https://docs.pytorch.org/vision/stable/models/generated/torchvision.models.mobilenet_v3_small.html)
with ImageNet initialization, a new six-class head and an additional branch
for normalized box width, height and aspect ratio. The geometry is apparent
size in the photo. It is unrelated to the planner's centimetre scale.

Training used Diego Spaziani’s (2025),
[Indoor Climbing Gym Hold Classification Dataset v3](https://doi.org/10.34740/KAGGLE/DSV/13795579),
[CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/).
We use this same license for the fine-tuned classifier weights. The source
code remains under the repository license. We used the 129 dated real
training photos with 11,215 annotated crops, excluding synthetic collages.
Crops have an 11% margin on each side and are resized to 80×80. Augmentation
includes mirroring, brightness, channel shifts, grayscale, downsampling and
size noise. We selected the checkpoint by validation accuracy at fixed 60%
coverage on the original 16 real validation photos. The [class order](https://github.com/Marcuss2106/indoor-climbing-gym-hold-classification#dataset)
is crimp, jug, pinch, pocket, slope and volume. Slope maps to `sloper`.
The dataset has no foot-only label.

## Optional models

- [FreeClimbs YOLOv8n](https://huggingface.co/jwlarocque/yolov8n-freeclimbs-detect-2) by John LaRocque, AGPL-3.0.
- [CRUX ONNX](https://github.com/AEYohn/crux-models/releases/tag/holds-v1), AEYohn's conversion of d12's Mask R-CNN hold model. See the [MIT notice](https://github.com/AEYohn/crux-models/blob/main/LICENSE-d12).

`python -m vision.fetch crux` installs just the segmenter for the balanced
profile. `python -m vision.fetch model` also installs FreeClimbs for full.
The setup script checks sizes and SHA-256 digests before placing these
unmodified weights in `data/cache`.

## Rebuilding

Only model maintainers need PyTorch. Use a separate Python 3.12 environment
and run these commands from the repository root.

```sh
python -m pip install torch==2.15.0 torchvision==0.30.0 ultralytics==8.4.239 onnx==1.20.1
python -m vision.fetch training
python -m vision.fetch types
python -m vision.models.export
python -m vision.models.train_shape
```

The exports go into `data/cache` for comparison. The training script uses
MPS when available and falls back to CPU. Training can vary across devices.
Only replace a bundled model and its hash in `vision/detector.py` or
`vision/shape.py` together after re-evaluating it. The service loads ONNX
files only. The training and conversion scripts restrict checkpoint loading
to pinned weights with `weights_only=True`.
