import time
import uuid
from fastapi import FastAPI, Depends, HTTPException, Security, Request
from fastapi.security import APIKeyHeader
from app.core.config import settings

STARTED_AT = time.time()
app = FastAPI(title="CortexCode AI Service", version="1.1.0")
_stats = {"active_jobs": 0, "failed_jobs": 0, "last_success_at": None}


@app.middleware("http")
async def track_requests_and_correlation(request: Request, call_next):
    correlation_id = request.headers.get("X-Request-ID") or str(uuid.uuid4())
    is_ai_work = request.url.path.startswith("/ai/")
    if is_ai_work:
        _stats["active_jobs"] += 1
    try:
        response = await call_next(request)
        if is_ai_work:
            if response.status_code >= 500:
                _stats["failed_jobs"] += 1
            else:
                _stats["last_success_at"] = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
        response.headers["X-Request-ID"] = correlation_id
        return response
    except Exception:
        if is_ai_work:
            _stats["failed_jobs"] += 1
        raise
    finally:
        if is_ai_work and _stats["active_jobs"] > 0:
            _stats["active_jobs"] -= 1

api_key_header = APIKeyHeader(name="X-AI-Service-Token", auto_error=False)


def verify_token(api_key_header: str = Security(api_key_header)):
    if not api_key_header or api_key_header != settings.AI_SERVICE_TOKEN:
        raise HTTPException(
            status_code=403,
            detail="Could not validate credentials",
        )
    return api_key_header


@app.get("/health")
def health_check():
    gemini_configured = bool(settings.GEMINI_API_KEY or settings.GOOGLE_API_KEY)
    groq_configured = bool(settings.GROQ_API_KEY)
    huggingface_configured = bool(settings.HUGGINGFACE_API_KEY)
    openai_configured = bool(settings.OPENAI_API_KEY)
    return {
        "status": "ok",
        "service": "ai-service",
        "version": app.version,
        "uptime_seconds": round(time.time() - STARTED_AT, 1),
        "active_jobs": _stats["active_jobs"],
        "failed_jobs": _stats["failed_jobs"],
        "last_success_at": _stats["last_success_at"],
        "providers": {
            "gemini": gemini_configured,
            "groq": groq_configured,
            "huggingface": huggingface_configured,
            "openai": openai_configured,
        },
        "embedding_dimensions": settings.EMBEDDING_DIMENSIONS,
    }


@app.get("/secure-ping", dependencies=[Depends(verify_token)])
def secure_ping():
    return {"status": "ok", "message": "Authentication successful"}


from app.api.endpoints import router as api_router

app.include_router(api_router, prefix="/ai")
