"""Explicit, offline-before-use setup. No downloads in the upload service."""
import argparse
from concurrent.futures import ThreadPoolExecutor
import hashlib
import json
from pathlib import Path
from tempfile import NamedTemporaryFile
from urllib.parse import quote
from urllib.request import urlopen

CACHE = Path(__file__).resolve().parents[1] / "data/cache"
SOURCE = 'diegospaziani/indoor-climbing-gym-hold-classification-dataset'
ARCHIVE = CACHE / 'types.zip'
DIGEST = '84a944e1193e5eb1fc7d4ef87dbde2b38002222f6fc249f4e3d6eaccb35bfdcd'
MODEL = "jwlarocque/yolov8n-freeclimbs-detect-2"
VERSION = "70bfd1ab33c90a8d5e37715843daf72416f88335"
SHA256 = "259d177668a608bbd0ac1b440563e4f3e34448e205711b6faf21459088df0ed1"
CRUX_URL = "https://github.com/AEYohn/crux-models/releases/download/holds-v1/holds-int8mm-fp16w.onnx"
CRUX_SHA256 = "e61d3c1d0e6c3f96f935eaeba50183715a574db0a23f960d80782f4c9a0a5370"
DATASET = "ClimbVision/ClimbInst"
REV = "7a0b29a83e7db05caedcab68cbbc41bb28c29840"


def download(url, limit):
    with urlopen(url, timeout=90) as response:
        blob = response.read(limit + 1)
    if len(blob) > limit:
        raise ValueError(f"Oversized response: {url}")
    return blob


def fetch(path, url, size, sha256=None, git=None):
    def valid(file):
        if file.stat().st_size != size:
            return False
        with file.open('rb') as stream:
            if sha256:
                return hashlib.file_digest(stream, 'sha256').hexdigest() == sha256
            return hashlib.sha1(f"blob {size}\0".encode() + stream.read()).hexdigest() == git

    if path.is_file() and valid(path):
        return
    path.parent.mkdir(parents=True, exist_ok=True)
    with NamedTemporaryFile(dir=path.parent, delete=False) as temp:
        staging = Path(temp.name)
        try:
            with urlopen(url, timeout=90) as response:
                while chunk := response.read(1 << 20):
                    if temp.tell() + len(chunk) > size:
                        raise ValueError(f"Oversized response for {path}")
                    temp.write(chunk)
            temp.close()
            if not valid(staging):
                raise ValueError(f"Checksum failed for {path}")
            staging.replace(path)
        finally:
            staging.unlink(missing_ok=True)
    print(path.name, flush=True)


def dataset(split):
    meta = json.loads(download(f"https://huggingface.co/api/datasets/{DATASET}/revision/{REV}?blobs=true", 2_000_000))
    if meta["sha"] != REV:
        raise ValueError("Dataset revision changed")
    files = {f["rfilename"]: f for f in meta["siblings"]}
    images = sorted([p for p in files if p.startswith(split + "/images/") and p.endswith(".jpg")],
                    key=lambda p: hashlib.sha256(p.encode()).hexdigest())
    if len(images) != {"test": 50, "validation": 290}[split]:
        raise ValueError("Unexpected split")
    if split == "validation":
        images = images[:30]

    def pair(name):
        if Path(name).name != name or name in {".", ".."}:
            raise ValueError("Invalid name")
        for key in [f"{split}/images/{name}", f"{split}/annotations/{Path(name).stem}.json"]:
            file = files[key]
            if not 0 < file["size"] <= 20_000_000:
                raise ValueError("Unexpected file size")
            fetch(CACHE / "gym" / key, f"https://huggingface.co/datasets/{DATASET}/resolve/{REV}/{quote(key)}",
                  file["size"], file.get("lfs", {}).get("sha256"), file["blobId"])

    with ThreadPoolExecutor(max_workers=4) as pool:
        list(pool.map(pair, [p[len(split + "/images/"):] for p in images]))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", choices=["crux", "model", "validation", "test", "types", "training"])
    source = parser.parse_args().source
    if source in ("crux", "model"):
        fetch(CACHE / "crux.onnx", CRUX_URL, 74504468, CRUX_SHA256)
        if source == "model":
            fetch(CACHE / "freeclimbs.onnx", f"https://huggingface.co/{MODEL}/resolve/{VERSION}/yolov8n-freeclimbs-detect-2-fp32.onnx",
                  13695892, SHA256)
    elif source == "types":
        fetch(ARCHIVE, f"https://api.kaggle.com/v1/datasets/download/{SOURCE}?datasetVersionNumber=3",
              475869319, DIGEST)
    elif source == "training":
        fetch(CACHE / "mobile.pth", "https://download.pytorch.org/models/mobilenet_v3_small-047dcff4.pth",
              10306551, "047dcff4addef86ea5bc2eff13c9614dc11f47ab1160d0a71a25e7db994f4e1f")
        fetch(CACHE / "samo.pt", "https://huggingface.co/samolego/yolo-holds/resolve/"
              "d8783875ee4012c4c2813aa335abeb716cc53eb0/model.pt", 5438846,
              "79199357232266bf6ceb248a83058b6f115188debc1e368a1d3801ad1c47d9ac")
    else:
        dataset(source)
