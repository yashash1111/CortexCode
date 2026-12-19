import os
from pydantic_settings import BaseSettings, SettingsConfigDict
from typing import Optional

_PLACEHOLDER_TOKENS = {
    "",
    "internal-service-token",
    "dev-ai-service-token",
    "changeme",
    "secret",
    "test-token",
}


class Settings(BaseSettings):
    ENVIRONMENT: str = "development"
    AI_SERVICE_TOKEN: str = ""

    LLM_PROVIDER: str = "auto"
    LLM_MODEL: str = "gemini-2.5-flash"
    LLM_API_KEY: Optional[str] = None

    EMBEDDING_PROVIDER: str = "auto"
    EMBEDDING_MODEL: str = "gemini-embedding-001"
    EMBEDDING_API_KEY: Optional[str] = None
    EMBEDDING_DIMENSIONS: int = 1536

    GEMINI_API_KEY: Optional[str] = None
    GOOGLE_API_KEY: Optional[str] = None
    OPENAI_API_KEY: Optional[str] = None

    REQUEST_TIMEOUT_SECONDS: float = 30.0
    CONNECT_TIMEOUT_SECONDS: float = 8.0
    MAX_CONCURRENT_AI_JOBS: int = 24
    CHUNK_SIZE: int = 1000
    CHUNK_OVERLAP: int = 200
    TOP_K_RESULTS: int = 5

    model_config = SettingsConfigDict(env_file=".env", extra="ignore")


settings = Settings()


def is_production_env() -> bool:
    env = settings.ENVIRONMENT.strip().lower()
    return env in {"production", "prod", "staging"} or bool(
        os.getenv("RENDER") or os.getenv("RENDER_SERVICE_ID") or os.getenv("FLY_APP_NAME")
    )


def is_valid_service_token(token: Optional[str]) -> bool:
    cleaned = (token or "").strip()
    if not cleaned or cleaned.lower() in _PLACEHOLDER_TOKENS:
        return False
    if is_production_env() and len(cleaned) < 24:
        return False
    return True


if is_production_env() and not is_valid_service_token(settings.AI_SERVICE_TOKEN):
    raise RuntimeError(
        "AI_SERVICE_TOKEN must be explicitly configured (non-placeholder, >= 24 chars) in production/staging."
    )
