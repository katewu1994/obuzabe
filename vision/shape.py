"""Preview-only grip estimates. Coordinates are normalized to the training long side."""
from pathlib import Path

import cv2 as cv
import numpy as np

CLASSES = ('crimp', 'jug', 'pinch', 'pocket', 'sloper', 'volume')
SHAPE_MODEL = Path(__file__).with_name('models') / 'shape.onnx'
SHAPE_SHA256 = 'ae75dc17f4c5450a62c9041b1e236bc7097073f99f99fea0acae55798513b445'


def features(image, boxes):
    h, w = image.shape[:2]
    rgb, sizes = [], []
    for left, top, right, bottom in boxes:
        dx, dy = right - left, bottom - top
        x, y = max(0, round(left - .11*dx)), max(0, round(top - .11*dy))
        r, b = min(w, round(right + .11*dx)), min(h, round(bottom + .11*dy))
        rgb.append(cv.resize(image[y:b, x:r], (80, 80))[:, :, ::-1])
        sizes.append([dx, dy])
    wh = np.log(np.array(sizes, np.float32) * (4000 / max(w, h))) - 4.9
    return np.stack(rgb).transpose(0, 3, 1, 2), np.column_stack((wh, wh[:, 0] - wh[:, 1]))


def classify(model, image, holds):
    for start in range(0, len(holds), 32):
        batch = holds[start:start+32]
        crops, sizes = features(image, [h['bbox'] for h in batch])
        logits, = model.run(None, {'crops': crops, 'size': sizes})
        exp = np.exp(logits - logits.max(axis=1, keepdims=True))
        for hold, scores in zip(batch, exp / exp.sum(axis=1, keepdims=True)):
            index = scores.argmax()
            score = float(scores[index])
            hold['shapeScore'] = round(score, 4)
            hold['shape'] = CLASSES[index] if score >= .80 else 'unknown'
