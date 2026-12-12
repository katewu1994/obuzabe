"""Exercise the private service without network requests or local credentials."""

from hashlib import sha256
from io import BytesIO
from secrets import token_hex

from fastapi.testclient import TestClient
from PIL import Image

from backend import app
from services.motion.tests.test_api import payload


def test_private_service_fails_closed(monkeypatch):
    with TestClient(app) as client:
        for method, path in [("GET", "/health"), ("POST", "/v1/solve"), ("POST", "/analyze")]:
            monkeypatch.delenv("MOTION_SERVICE_TOKEN", raising=False)
            assert client.request(method, path).status_code == 503
            monkeypatch.setenv("MOTION_SERVICE_TOKEN", token_hex())
            assert client.request(method, path).status_code == 401
            headers = {"Authorization": "Bearer " + token_hex()}
            assert client.request(method, path, headers=headers).status_code == 401
        for path in ("/openapi.json", "/docs", "/redoc"):
            assert client.get(path).status_code == 404


def test_shared_service_accepts_both_requests(monkeypatch):
    token = token_hex()
    monkeypatch.setenv("MOTION_SERVICE_TOKEN", token)
    photo = BytesIO()
    Image.new("RGB", (96, 96)).save(photo, "PNG")
    with TestClient(app, headers={"Authorization": "Bearer " + token}) as client:
        assert client.get("/health").json() == {"status": "ok", "version": 1}
        motion = client.post("/v1/solve", json=payload())
        assert motion.status_code == 200
        assert len(motion.json()["candidates"]) == 1
        preview = client.post("/analyze", files={"file": ("wall", photo.getvalue())})
        assert preview.status_code == 200
        assert preview.json()["sha256"] == sha256(photo.getvalue()).hexdigest()
