from typing import Protocol
from pydantic import BaseModel, Field, ValidationError

from app.schemas.actions import ProposedAction
from app.schemas.chat import WorkflowStage
from app.schemas.memory import MemoryCandidate
import re

class TokenUsage(BaseModel):
    prompt_tokens: int = 0
    completion_tokens: int = 0
    total_tokens: int = 0


class LLMResult(BaseModel):
    reply: str
    abstained: bool = False
    next_stage: WorkflowStage = "context_gathering"
    memory_candidates: list[MemoryCandidate] = Field(default_factory=list)
    proposed_actions: list[ProposedAction] = Field(default_factory=list)
    rationales: list[str] = Field(default_factory=list)
    usage: TokenUsage = Field(default_factory=TokenUsage)


class LLMOutputError(Exception):
    """Raised when an LLM returns non-JSON or schema-invalid output."""


class LLMProviderError(Exception):
    """Raised on upstream HTTP/rate-limit/network failures (distinct from bad JSON)."""


class LLMProvider(Protocol):
    def generate(
        self,
        system_prompt: str,
        user_prompt: str,
        messages: list[dict[str, str]] | None = None,
    ) -> LLMResult: ...


def parse_llm_json(raw_text: str, usage: TokenUsage | None = None) -> LLMResult:
    text = re.sub(r"^```[a-zA-Z0-9_+-]*\s*|\s*```$", "", raw_text.strip())
    try:
        result = LLMResult.model_validate_json(text)
        if usage is not None:
            result.usage = usage
    except ValidationError as e:
        raise LLMOutputError(f"Invalid LLM output: {e}") from e
    return result 