import asyncio
from contextlib import asynccontextmanager
import hmac
import time
import uuid
from fastapi import FastAPI, Depends, HTTPException, Security, Request
from fastapi.responses import JSONResponse
from fastapi.security import APIKeyHeader
from app.core.config import settings, is_valid_service_token

STARTED_AT = time.time()
_stats = {"active_jobs": 0, "failed_jobs": 0, "last_success_at": None, "shutting_down": False}
_ai_semaphore: asyncio.Semaphore | None = None


def _get_semaphore() -> asyncio.Semaphore:
    global _ai_semaphore
    if _ai_semaphore is None:
        _ai_semaphore = asyncio.Semaphore(max(1, settings.MAX_CONCURRENT_AI_JOBS))
    return _ai_semaphore


@asynccontextmanager
async def lifespan(_app: FastAPI):
    _stats["shutting_down"] = False
    yield
    _stats["shutting_down"] = True
    # Wait briefly for in-flight AI jobs to finish during graceful shutdown
    deadline = time.time() + 5.0
    while _stats["active_jobs"] > 0 and time.time() < deadline:
        await asyncio.sleep(0.05)


app = FastAPI(title="CortexCode AI Service", version="1.2.0", lifespan=lifespan)


@app.middleware("http")
async def track_requests_and_correlation(request: Request, call_next):
    correlation_id = request.headers.get("X-Request-ID") or str(uuid.uuid4())
    is_ai_work = request.url.path.startswith("/ai/")
    if is_ai_work:
        if _stats["shutting_down"]:
            return JSONResponse(status_code=503, content={"detail": "Service is shutting down"})
        sem = _get_semaphore()
        try:
            await asyncio.wait_for(sem.acquire(), timeout=2.0)
        except asyncio.TimeoutError:
            return JSONResponse(status_code=429, content={"detail": "AI service concurrency limit reached. Please retry."})
        _stats["active_jobs"] += 1
        try:
            response = await call_next(request)
            if response.status_code >= 500:
                _stats["failed_jobs"] += 1
            elif response.status_code < 400:
                _stats["last_success_at"] = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
            response.headers["X-Request-ID"] = correlation_id
            return response
        except Exception:
            _stats["failed_jobs"] += 1
            raise
        finally:
            if _stats["active_jobs"] > 0:
                _stats["active_jobs"] -= 1
            sem.release()

    response = await call_next(request)
    response.headers["X-Request-ID"] = correlation_id
    return response


api_key_header = APIKeyHeader(name="X-AI-Service-Token", auto_error=False)


def verify_token(api_key_header: str = Security(api_key_header)):
    configured = (settings.AI_SERVICE_TOKEN or "").strip()
    if not configured or not is_valid_service_token(configured):
        raise HTTPException(
            status_code=503,
            detail="Service authentication is not configured",
        )
    if not api_key_header or not hmac.compare_digest(api_key_header.strip(), configured):
        raise HTTPException(
            status_code=403,
            detail="Could not validate credentials",
        )
    return api_key_header


@app.get("/health/live")
def liveness_check():
    return {
        "status": "alive",
        "service": "ai-service",
        "version": app.version,
        "uptime_seconds": round(time.time() - STARTED_AT, 1),
    }


def _has_real_key(val: str | None) -> bool:
    cleaned = (val or "").strip()
    return bool(cleaned and cleaned.lower() not in {"dummy", "changeme", "none", "null"})


def _build_readiness_payload():
    gemini_configured = _has_real_key(settings.GEMINI_API_KEY) or _has_real_key(settings.GOOGLE_API_KEY)
    openai_configured = _has_real_key(settings.OPENAI_API_KEY)
    any_provider = gemini_configured or openai_configured
    token_safe = is_valid_service_token(settings.AI_SERVICE_TOKEN)
    ready = any_provider and token_safe and not _stats["shutting_down"]
    return ready, {
        "status": "ok" if ready else "degraded",
        "ready": ready,
        "service": "ai-service",
        "version": app.version,
        "uptime_seconds": round(time.time() - STARTED_AT, 1),
        "active_jobs": _stats["active_jobs"],
        "failed_jobs": _stats["failed_jobs"],
        "last_success_at": _stats["last_success_at"],
        "providers": {
            "gemini": gemini_configured,
            "openai": openai_configured,
        },
        "embedding_dimensions": settings.EMBEDDING_DIMENSIONS,
    }


@app.get("/health/ready")
def readiness_check():
    ready, payload = _build_readiness_payload()
    return JSONResponse(status_code=200 if ready else 503, content=payload)


@app.get("/health")
def health_check():
    _ready, payload = _build_readiness_payload()
    return payload


@app.get("/secure-ping", dependencies=[Depends(verify_token)])
def secure_ping():
    return {"status": "ok", "message": "Authentication successful"}


from app.api.endpoints import router as api_router

app.include_router(api_router, prefix="/ai")
