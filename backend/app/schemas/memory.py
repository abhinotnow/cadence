"""Memory system for Tempo"""

from datetime import datetime, timezone
from typing import Literal
from uuid import uuid4
from pydantic import BaseModel, Field, field_validator, model_validator

MemoryCategory = Literal["goal", "habit", "preference", "constraint", "routine_stage"]
MemoryStatus = Literal["active", "superseded", "expired"]
MemoryScope = Literal["global", "long_term", "short_term"]

class MemoryProvenance(BaseModel):
    source: Literal["onboarding", "chat", "manual"]
    turn_id: str | None = None


class MemoryItem(BaseModel):
    id: str = Field(default_factory=lambda: str(uuid4()))
    category: MemoryCategory
    subject_key: str
    content: str
    provenance: MemoryProvenance
    confidence: float = Field(ge=0.0, le=1.0)
    scope: MemoryScope = "global"
    reinforcement_count: int = Field(default = 1, ge=1)
    last_accessed_at: datetime = Field(default_factory = lambda: datetime.now(timezone.utc))
    created_at: datetime = Field(default_factory=lambda: datetime.now(timezone.utc))
    valid_from: datetime = Field(default_factory=lambda: datetime.now(timezone.utc))
    valid_until: datetime | None = None
    status: MemoryStatus = "active"
    superseded_by: str | None = None
    shareable: bool = True

    @field_validator("subject_key")
    @classmethod
    def normalize_subject_key(cls, value: str) -> str:
        cleaned = value.strip().lower().replace(" ", "_")
        if not cleaned:
            raise ValueError("subject_key cannot be empty")
        return cleaned

    @field_validator("content")
    @classmethod
    def validate_content(cls, value: str) -> str:
        cleaned = value.strip()
        if not cleaned:
            raise ValueError(" memory content cannot be None")
        return cleaned

    @model_validator(mode="after")
    def validate_lifecycle(self) -> "MemoryItem":
        if self.valid_until is not None and self.valid_until <= self.valid_from:
            raise ValueError("valid_until must be after valid_from")
        if self.status == "superseded" and self.superseded_by is None:
            raise ValueError("MemoryItem cannot be superseded without specifying what it is superseded by")
        return self

class MemoryCandidate(BaseModel):
    """Proposed memory extracted from a chat turn before MemoryService assigns IDs/supersession."""
    category: MemoryCategory
    subject_key: str
    content: str
    scope: MemoryScope = "global"
    operation: Literal["add", "reinforce", "supersede"] = "add"
    confidence: float = Field(ge=0.0, le=1.0)
    valid_until: datetime | None = None