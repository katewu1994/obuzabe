"""Read only original gym photos from the published YOLO split, excluding synthetic collages."""
import hashlib
import zipfile

import numpy as np

from .fetch import ARCHIVE, DIGEST


def photos(split):
    with ARCHIVE.open('rb') as stream:
        if hashlib.file_digest(stream, 'sha256').hexdigest() != DIGEST:
            raise ValueError('Unexpected classification dataset checksum')
    prefix = f'Final_Dataset/{split}/images/2025'
    with zipfile.ZipFile(ARCHIVE) as archive:
        names = sorted(path for path in archive.namelist() if path.startswith(prefix) and path.endswith('.jpg'))
        if len(names) != {'train': 129, 'valid': 16, 'test': 15}[split]:
            raise ValueError('Incomplete dataset')
        for path in names:
            labels = path.replace('/images/', '/labels/').replace('.jpg', '.txt')
            rows = np.array([list(map(float, line.split())) for line in archive.read(labels).splitlines() if line])
            center, half = rows[:, 1:3], rows[:, 3:5] * .5
            boxes = np.column_stack((center-half, center+half)) * [3000, 4000, 3000, 4000]
            yield path.split('/')[-1], archive.read(path), boxes, rows[:, 0].astype(int)
