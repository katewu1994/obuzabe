"""Optional offline reproduction of the grip classifier. Never load training data in the API."""
import copy
import hashlib

import cv2 as cv
import numpy as np
import torch
from torch import nn
import torch.nn.functional as F
from torchvision.models import mobilenet_v3_small

from vision.fetch import CACHE
from vision.shape import CLASSES, features
from vision.typed import photos


def dataset(split, device):
    images, sizes, targets = [], [], []
    for _, raw, boxes, labels in photos(split):
        image = cv.imdecode(np.frombuffer(raw, np.uint8), cv.IMREAD_COLOR)
        if image.shape[:2] != (4000, 3000):
            raise ValueError('Label dimensions disagree with the photo')
        crops, geometry = features(image, boxes)
        images.append(crops)
        sizes.append(geometry)
        targets.append(labels)
    return tuple(torch.from_numpy(np.concatenate(items)).to(device) for items in (images, sizes, targets))


def augment(x, geometry):
    n, device = len(x), x.device
    x = torch.where(torch.rand(n, 1, 1, 1, device=device) > .5, x, x.flip(-1))
    x = x * (torch.rand(n, 3, 1, 1, device=device) * .25 + .875)
    x = (x + (torch.rand(n, 1, 1, 1, device=device) * .25 - .125)).clip(0, 1)
    # Decouple resolution from type. Small distant holds should not all look like crimps.
    for edge, probability in [(20, .22), (40, .28)]:
        low = F.interpolate(x, size=(edge, edge), mode='bilinear', align_corners=False)
        low = F.interpolate(low, size=(80, 80), mode='bilinear', align_corners=False)
        x = torch.where(torch.rand(n, 1, 1, 1, device=device) < probability, low, x)
    x = torch.where(torch.rand(n, 1, 1, 1, device=device) < .2, x.mean(1, keepdim=True), x)
    return x, geometry + torch.randn(n, 1, device=device) * .35


class Classifier(nn.Module):
    def __init__(self):
        super().__init__()
        path = CACHE / 'mobile.pth'
        digest = '047dcff4addef86ea5bc2eff13c9614dc11f47ab1160d0a71a25e7db994f4e1f'
        if hashlib.sha256(path.read_bytes()).hexdigest() != digest:
            raise ValueError('Invalid MobileNetV3 checksum')
        net = mobilenet_v3_small()
        net.load_state_dict(torch.load(path, map_location='cpu', weights_only=True))
        self.features = net.features
        self.head = nn.Sequential(nn.BatchNorm1d(576), nn.Dropout(.25), nn.Linear(576, 128),
                                  nn.BatchNorm1d(128), nn.SiLU(), nn.Dropout(.1), nn.Linear(128, len(CLASSES)))
        self.size = nn.Sequential(nn.Linear(3, 24), nn.SiLU(), nn.Linear(24, len(CLASSES)))
        self.register_buffer('mean', torch.tensor([.485, .456, .406])[None, :, None, None])
        self.register_buffer('std', torch.tensor([.229, .224, .225])[None, :, None, None])

    def forward(self, crops, size):
        x = crops.float() / 255
        if self.training:
            x, size = augment(x, size)
        x = self.features((x-self.mean) / self.std).mean((2, 3))
        return self.head(x) + self.size(size)


def train():
    torch.manual_seed(13)
    torch.set_num_threads(5)
    device = 'mps' if torch.backends.mps.is_available() else 'cpu'
    images, sizes, labels = dataset('train', device)
    x, size, y = dataset('valid', device)
    model = Classifier().to(device, memory_format=torch.channels_last)
    optimizer = torch.optim.AdamW([{'params': model.features.parameters(), 'lr': .00065},
                                   {'params': model.head.parameters(), 'lr': .002},
                                   {'params': model.size.parameters(), 'lr': .008}], weight_decay=.01)
    schedule = torch.optim.lr_scheduler.CosineAnnealingLR(optimizer, 10)
    best_accuracy, best_state = -1, None
    for epoch in range(10):
        model.train()
        for i in torch.randperm(len(labels), device=device).split(96):
            optimizer.zero_grad(set_to_none=True)
            loss = F.cross_entropy(model(images[i], sizes[i]), labels[i], label_smoothing=.02)
            loss.backward()
            optimizer.step()
        schedule.step()
        model.eval()
        with torch.no_grad():
            indices = torch.arange(len(y), device=device).split(128)
            prob = torch.cat([model(x[i], size[i]) for i in indices]).softmax(1)
            score, cls = prob.max(1)
            # Compare checkpoints at the same validation coverage.
            confident = score.argsort(descending=True)[:int(.6 * len(y))]
            accuracy = (cls == y).float()[confident].mean().item()
            print(epoch + 1, accuracy, flush=True)
            if accuracy > best_accuracy:
                best_accuracy, best_state = accuracy, copy.deepcopy(model.state_dict())
    model.cpu().load_state_dict(best_state)
    example = torch.zeros((2, 3, 80, 80), dtype=torch.uint8), torch.zeros((2, 3))
    torch.onnx.export(model, example, str(CACHE / 'shape.onnx'), dynamo=False, opset_version=17,
                      input_names=['crops', 'size'], output_names=['logits'],
                      dynamic_axes={key: {0: 'count'} for key in ('crops', 'size', 'logits')})


if __name__ == '__main__':
    train()
