"""Typed request/response models for POST /debug/inspect (zero-LLM diagnostic Lab)."""

from datetime import datetime
from typing import Annotated, Literal, Union
from pydantic import BaseModel, Field

from app.schemas.actions import PendingAction, ProposedAction
from app.schemas.cadence import CadenceSnapshot
from app.schemas.memory import MemoryCandidate, MemoryItem


class PrivacyInspectRequest(BaseModel):
    mode: Literal["privacy"]
    text: str = Field(min_length=1, max_length=2000)


class RetrievalInspectRequest(BaseModel):
    mode: Literal["retrieval"]
    query: str = Field(min_length=1, max_length=500)
    top_k: int = Field(default=5, ge=1, le=20)
    memories: list[MemoryItem] | None = Field(default=None, max_length=200)


class ActionsInspectRequest(BaseModel):
    mode: Literal["actions"]
    actions: list[ProposedAction] = Field(max_length=50)
    snapshot: CadenceSnapshot | None = None


class LifecycleInspectRequest(BaseModel):
    mode: Literal["lifecycle"]
    existing: list[MemoryItem] = Field(default_factory=list, max_length=200)
    candidates: list[MemoryCandidate] = Field(default_factory=list, max_length=50)
    now: datetime | None = None


InspectRequest = Annotated[
    Union[
        PrivacyInspectRequest,
        RetrievalInspectRequest,
        ActionsInspectRequest,
        LifecycleInspectRequest,
    ],
    Field(discriminator="mode"),
]


class PrivacyInspectResponse(BaseModel):
    mode: Literal["privacy"] = "privacy"
    original_text: str
    sanitized_text: str
    framed_text: str
    regex_counts: dict[str, int] = Field(default_factory=dict)
    ner_counts: dict[str, int] = Field(default_factory=dict)
    total_counts: dict[str, int] = Field(default_factory=dict)


class RetrievalRankedItem(BaseModel):
    id: str
    subject_key: str
    category: str
    content: str
    scope: str
    bm25_score: float
    bm25_rank: int | None = None
    dense_score: float
    dense_rank: int | None = None
    rrf_score: float
    rrf_rank: int | None = None
    final_score: float
    final_rank: int


class RetrievalInspectResponse(BaseModel):
    mode: Literal["retrieval"] = "retrieval"
    query: str
    vault_size: int
    eligible_count: int
    filtered_out_count: int
    bm25_latency_ms: float
    hybrid_latency_ms: float
    items: list[RetrievalRankedItem] = Field(default_factory=list)


class ActionsInspectResponse(BaseModel):
    mode: Literal["actions"] = "actions"
    results: list[PendingAction] = Field(default_factory=list)


class LifecycleInspectResponse(BaseModel):
    mode: Literal["lifecycle"] = "lifecycle"
    before: list[MemoryItem] = Field(default_factory=list)
    after: list[MemoryItem] = Field(default_factory=list)
    expired_ids: list[str] = Field(default_factory=list)
    mutated_ids: list[str] = Field(default_factory=list)
