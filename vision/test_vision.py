import hashlib
import json

import numpy as np
import pytest
from fastapi.testclient import TestClient

from .analyze import analyze, cv, overlaps
from .evaluate import DATA, DEFAULT_DETECTIONS, evaluate
from .server import app

PHOTO = DATA / "wall/wall.jpg"
RAW = DATA / "wall/wall.detected.json"


def test_repeatable_refinement_preserves_input_and_passes_both_scopes(tmp_path, capsys):
    proposals = json.loads(RAW.read_text())
    result = analyze(PHOTO.read_bytes(), PHOTO.name, proposals)
    initial = len(proposals["holds"])
    assert result["holds"][:initial] == json.loads(RAW.read_text())["holds"]
    assert len(result["holds"]) > initial
    assert all(h["shape"] == "unknown" for h in result["holds"][initial:])
    assert result == json.loads(DEFAULT_DETECTIONS.read_text())
    generated = tmp_path / "refined.json"
    generated.write_text(json.dumps(result))
    assert evaluate(generated)
    output = capsys.readouterr().out
    assert "Demo coverage" in output and "All routes" in output
    assert not evaluate(RAW)
    assert "C04" in capsys.readouterr().out


def test_rejects_mismatched_proposals():
    other = json.loads(RAW.read_text())
    other["sha256"] = "0" * 64
    with pytest.raises(ValueError, match="another photo"):
        analyze(PHOTO.read_bytes(), PHOTO.name, other)


def test_nms_suppresses_duplicates_and_inset_fragments():
    assert overlaps([1, 1, 20, 20], [2, 2, 21, 21], .25)
    assert overlaps([1, 1, 20, 20], [8, 8, 10, 12], .25)
    assert not overlaps([1, 1, 20, 20], [19, 19, 44, 44], .25)


def test_local_onnx_input_and_raw_box_projection(monkeypatch):
    class Detector:
        def setInput(self, tensor):
            assert tensor.shape == (1, 3, 256, 256)

        def forward(self):
            # The photo occupies 159 rows below 48 rows of letterbox padding.
            candidates = [[128, 127.5, 12, 12, .9], [128, 127.5, 12, 12, .8], [90, 90, 10, 10, .1]]
            return np.array(candidates, dtype=np.float32).T[None, ...]

    monkeypatch.setattr(cv.dnn, "readNetFromONNX", lambda _: Detector())
    result = analyze(PHOTO.read_bytes(), PHOTO.name, detector="local.onnx", side=256, count=1)
    assert result["provenance"]["initial"] == 1
    hold = result["holds"][0]
    assert hold["conf"] == .9
    assert abs(hold["center"]["x"] - result["imageSize"]["w"]/2) < 2
    assert abs(hold["center"]["y"] - result["imageSize"]["h"]/2) < 2


def test_contrast_only_upload_is_uncalibrated(monkeypatch):
    monkeypatch.setenv("VISION_PROFILE", "opencv")
    raw = PHOTO.read_bytes()
    with TestClient(app) as client:
        response = client.post("/analyze", files={"file": ("wall", raw, "application/octet-stream")})
        assert response.status_code == 200
        preview = response.json()
        assert preview["sha256"] == hashlib.sha256(raw).hexdigest()
        assert not preview["calibrated"]
        assert preview["stats"]["autoDetected"] == len(preview["holds"]) > 0
        assert all(h["shape"] == "unknown" and h["route"] is None for h in preview["holds"])
        assert client.post("/analyze", files={"other": ("wall", raw)}).status_code == 400
        assert client.post("/analyze", content=b"invalid", headers={"content-type": "image/jpeg"}).status_code == 422
        assert client.post("/analyze", content=b"invalid").status_code == 415
