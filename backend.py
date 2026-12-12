"""Private Vercel entry point shared by the motion and vision services."""

from fastapi import Depends, FastAPI

from services.motion.main import health, require_service_token, solve
from vision.server import analyze_upload

app = FastAPI(openapi_url=None, dependencies=[Depends(require_service_token)])
app.get("/health")(health)
app.post("/v1/solve")(solve)
app.post("/analyze")(analyze_upload)
