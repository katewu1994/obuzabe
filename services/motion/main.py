"""Single-process local motion service. Only numerical movement data crosses the boundary."""

import os
import secrets
from threading import Lock

from fastapi import Depends, FastAPI, HTTPException, Request
from pydantic import ValidationError
from starlette.concurrency import run_in_threadpool
from starlette.requests import ClientDisconnect

from .contracts import SolveRequest, SolveResponse
from .solver import solve_candidate

app = FastAPI(openapi_url=None)
MAX_BODY_BYTES = 128 * 1024
_busy = Lock()


@app.get("/health")
async def health():
    return {"status": "ok", "version": 1}


def require_service_token(request: Request) -> None:
    secret = os.getenv("MOTION_SERVICE_TOKEN", "").strip()
    if not secret:
        raise HTTPException(503, "Service unavailable")
    values = request.headers.getlist("authorization")
    scheme, _, credential = values[0].partition(" ") if len(values) == 1 else ("", "", "")
    if scheme.lower() != "bearer" or not secrets.compare_digest(credential.encode(), secret.encode()):
        raise HTTPException(401, "Unauthorized", headers={"WWW-Authenticate": "Bearer"})


def _authorize_local(request: Request) -> None:
    if os.getenv("MOTION_SERVICE_TOKEN"):
        require_service_token(request)


async def _read_request(request: Request) -> SolveRequest:
    if request.headers.get("content-type", "").partition(";")[0].strip().lower() != "application/json":
        raise HTTPException(415, "Expected application/json")
    length = request.headers.get("content-length")
    if length is not None:
        if not length.isascii() or not length.isdecimal():
            raise HTTPException(400, "Invalid content length")
        if len(length) > 10 or int(length) > MAX_BODY_BYTES:
            raise HTTPException(413, "Request too large")
    # Enforce the actual byte count for chunked bodies and misleading headers.
    body = bytearray()
    try:
        async for chunk in request.stream():
            if len(body) + len(chunk) > MAX_BODY_BYTES:
                raise HTTPException(413, "Request too large")
            body.extend(chunk)
        return SolveRequest.model_validate_json(body)
    except ClientDisconnect:
        raise HTTPException(400, "Incomplete request") from None
    except ValidationError:
        raise HTTPException(422, "Invalid motion request") from None


def _solve(request: SolveRequest) -> SolveResponse:
    # Keep the slot until the worker exits, even if the client disconnects.
    if not _busy.acquire(blocking=False):
        raise HTTPException(503, "Solver busy", headers={"Retry-After": "1"})
    try:
        result = SolveResponse(
            version=1,
            candidates=[
                solve_candidate(candidate, request.heightCm, request.ape, candidate.mobilityLimit or request.mobility)
                for candidate in request.candidates
            ],
        )
        result.check_against(request)
        return result
    except Exception:
        raise HTTPException(500, "Motion solver failed") from None
    finally:
        _busy.release()


@app.post("/v1/solve", dependencies=[Depends(_authorize_local)])
async def solve(request: Request) -> SolveResponse:
    payload = await _read_request(request)
    return await run_in_threadpool(_solve, payload)
