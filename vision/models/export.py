"""Recreate holds.onnx from the pinned samolego YOLO26n checkpoint.

Run only for model maintenance, from a separate export environment.
"""
import hashlib
import io

import torch
from torch import nn
from ultralytics.nn.modules import C2PSA, SPPF, Bottleneck, C3k2, Concat, Conv, DWConv, Detect
from ultralytics.nn.modules.block import C3k, PSABlock, Attention
from ultralytics.nn.tasks import DetectionModel

from vision.fetch import CACHE
SHA256 = '79199357232266bf6ceb248a83058b6f115188debc1e368a1d3801ad1c47d9ac'


def export():
    raw = (CACHE / 'samo.pt').read_bytes()
    if hashlib.sha256(raw).hexdigest() != SHA256:
        raise ValueError('Invalid model checksum')
    torch.set_num_threads(5)
    classes = [DetectionModel, nn.Sequential, Conv, nn.Conv2d, nn.BatchNorm2d, nn.SiLU,
               C3k2, nn.ModuleList, C3k, Bottleneck, SPPF, nn.Identity, nn.MaxPool2d, C2PSA,
               PSABlock, Attention, nn.Upsample, Concat, Detect, DWConv]
    with torch.serialization.safe_globals(classes):
        checkpoint = torch.load(io.BytesIO(raw), map_location='cpu', weights_only=True)
    model = DetectionModel('yolo26n.yaml', nc=2, verbose=False)
    model.load_state_dict(checkpoint['model'].state_dict())
    # Keep the dense prediction head for class-agnostic suppression across scales.
    model.end2end = False
    model.eval().fuse(verbose=False)
    head = model.model[-1]
    head.export, head.format, head.dynamic = True, 'onnx', False
    example = torch.zeros((1, 3, 1536, 1536))
    with torch.no_grad():
        if model(example).shape != (1, 6, 48384):
            raise ValueError('Unexpected detection head')
        torch.onnx.export(model, example, str(CACHE / 'holds.onnx'),
                          opset_version=17, dynamo=False, input_names=['images'], output_names=['boxes'])


if __name__ == '__main__':
    export()
