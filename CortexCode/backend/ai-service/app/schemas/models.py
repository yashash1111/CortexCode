from pydantic import BaseModel, Field, field_validator, model_validator
from typing import List, Literal, Optional, Any, Dict


class Message(BaseModel):
    role: Literal["system", "user", "assistant", "model"]
    content: str = Field(..., min_length=1, max_length=100_000)


class ChatRequest(BaseModel):
    messages: List[Message] = Field(..., min_length=1, max_length=100)
    model: Optional[str] = Field(default=None, max_length=120)
    provider: Optional[Literal["auto", "gemini", "openai"]] = None
    temperature: float = Field(default=0.7, ge=0.0, le=2.0)
    max_tokens: Optional[int] = Field(default=4096, ge=1, le=32768)
    stream: bool = False
    response_format: Optional[Literal["text", "json"]] = None

    @model_validator(mode="after")
    def validate_total_prompt_size(self):
        total_chars = sum(len(m.content) for m in self.messages)
        if total_chars > 250_000:
            raise ValueError("Total prompt size exceeds 250,000 characters.")
        return self


class ChatResponse(BaseModel):
    content: str
    model: str
    provider: str
    latency_ms: int
    usage: Dict[str, Any] = Field(default_factory=dict)


class EmbeddingRequest(BaseModel):
    inputs: List[str] = Field(..., min_length=1, max_length=128)
    model: Optional[str] = Field(default=None, max_length=120)
    provider: Optional[Literal["auto", "gemini", "openai"]] = None
    dimensions: int = Field(default=1536, ge=1, le=3072)

    @field_validator("inputs")
    @classmethod
    def validate_input_lengths(cls, values: List[str]) -> List[str]:
        for idx, text in enumerate(values):
            if not isinstance(text, str) or not text.strip():
                raise ValueError(f"Embedding input at index {idx} must be non-empty.")
            if len(text) > 16_000:
                raise ValueError(f"Embedding input at index {idx} exceeds 16,000 characters.")
        return values


class EmbeddingResponse(BaseModel):
    embeddings: List[List[float]]
    model: str
    provider: str
    dimensions: int
    latency_ms: int
    usage: Dict[str, Any] = Field(default_factory=dict)
