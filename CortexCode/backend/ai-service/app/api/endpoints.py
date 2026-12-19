import asyncio
import json
from typing import Literal, Optional
from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field, model_validator
from app.main import verify_token
from app.providers.provider import (
    get_llm_provider,
    get_embedding_provider,
    ProviderConfigurationError,
    ProviderExecutionError,
)
from app.schemas.models import ChatRequest, EmbeddingRequest
from app.parsing.doc_chunker import parse_and_chunk_pdf, parse_and_chunk_markdown
from app.parsing.code_parser import parse_and_chunk_code
from app.core.config import settings

router = APIRouter(dependencies=[Depends(verify_token)])


class ParseDocRequest(BaseModel):
    file_type: Literal["pdf", "md", "markdown"]
    source_path: str = Field(..., min_length=1, max_length=512)
    content_base64: Optional[str] = Field(default=None, max_length=28_000_000)
    text: Optional[str] = Field(default=None, max_length=2_000_000)
    chunk_size: int = Field(default=1200, ge=100, le=8000)
    chunk_overlap: int = Field(default=180, ge=0, le=2000)

    @model_validator(mode="after")
    def validate_chunk_params(self):
        if self.chunk_overlap >= self.chunk_size:
            raise ValueError("chunk_overlap must be smaller than chunk_size")
        return self


class ParseCodeRequest(BaseModel):
    file_path: str = Field(..., min_length=1, max_length=512)
    content: str = Field(..., max_length=2_000_000)
    language: Optional[str] = Field(default=None, max_length=64)
    max_chunk_chars: int = Field(default=2000, ge=200, le=16000)


@router.post("/code/parse-and-chunk")
async def parse_and_chunk_code_endpoint(request: ParseCodeRequest):
    try:
        return parse_and_chunk_code(
            content=request.content,
            file_path=request.file_path,
            language=request.language,
            max_chunk_chars=request.max_chunk_chars,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    except Exception:
        raise HTTPException(status_code=500, detail="Code parsing failed")


@router.post("/docs/parse-and-chunk")
async def parse_and_chunk_doc(request: ParseDocRequest):
    try:
        fmt = request.file_type.lower()
        if fmt == "pdf":
            if not request.content_base64:
                raise ValueError("content_base64 is required for PDF parsing")
            return parse_and_chunk_pdf(
                request.content_base64,
                request.source_path,
                chunk_size=request.chunk_size,
                chunk_overlap=request.chunk_overlap,
            )
        if fmt in ("md", "markdown"):
            if request.text is None:
                raise ValueError("text is required for Markdown parsing")
            return parse_and_chunk_markdown(
                request.text,
                request.source_path,
                chunk_size=request.chunk_size,
                chunk_overlap=request.chunk_overlap,
            )
        raise ValueError(f"Unsupported file_type: {request.file_type}")
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    except Exception:
        raise HTTPException(status_code=500, detail="Document parsing failed")


@router.post("/embed")
async def embed(request: EmbeddingRequest):
    provider = get_embedding_provider(request.provider or settings.EMBEDDING_PROVIDER)
    try:
        return await provider.embed(request)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    except ProviderConfigurationError as exc:
        raise HTTPException(status_code=503, detail=str(exc))
    except ProviderExecutionError as exc:
        raise HTTPException(status_code=502, detail=str(exc))


@router.post("/chat")
async def chat(request: ChatRequest):
    provider = get_llm_provider(request.provider or settings.LLM_PROVIDER)

    if request.stream:
        async def event_generator():
            try:
                async for token in provider.stream(request):
                    yield f"data: {json.dumps({'content': token})}\n\n"
                yield "data: [DONE]\n\n"
            except asyncio.CancelledError:
                return
            except ProviderConfigurationError as exc:
                yield f"data: {json.dumps({'error': str(exc)})}\n\n"
                yield "data: [DONE]\n\n"
            except ProviderExecutionError:
                yield f"data: {json.dumps({'error': 'AI provider stream failed'})}\n\n"
                yield "data: [DONE]\n\n"
            except Exception:
                yield f"data: {json.dumps({'error': 'Internal streaming error'})}\n\n"
                yield "data: [DONE]\n\n"

        return StreamingResponse(event_generator(), media_type="text/event-stream")

    try:
        return await provider.generate(request)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    except ProviderConfigurationError as exc:
        raise HTTPException(status_code=503, detail=str(exc))
    except ProviderExecutionError as exc:
        raise HTTPException(status_code=502, detail=str(exc))


@router.post("/explain")
async def explain(request: ChatRequest):
    provider = get_llm_provider(request.provider or settings.LLM_PROVIDER)
    try:
        return await provider.generate(request)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    except ProviderConfigurationError as exc:
        raise HTTPException(status_code=503, detail=str(exc))
    except ProviderExecutionError as exc:
        raise HTTPException(status_code=502, detail=str(exc))


@router.post("/bugs")
async def find_bugs(request: ChatRequest):
    provider = get_llm_provider(request.provider or settings.LLM_PROVIDER)
    try:
        return await provider.generate(request)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    except ProviderConfigurationError as exc:
        raise HTTPException(status_code=503, detail=str(exc))
    except ProviderExecutionError as exc:
        raise HTTPException(status_code=502, detail=str(exc))
