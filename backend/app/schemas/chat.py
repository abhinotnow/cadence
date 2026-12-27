from typing import Literal
from pydantic import BaseModel, Field

from app.schemas.actions import PendingAction
from app.schemas.cadence import CadenceSnapshot
from app.schemas.memory import MemoryItem

WorkflowStage = Literal[
    "onboarding",
    "context_gathering",
    "plan_proposal",
    "awaiting_approval",
    "applied_or_revised",
]


class ChatTurn(BaseModel):
    role: Literal["user", "assistant"]
    content: str = Field(max_length=4000)


class ChatRequest(BaseModel):
    message: str = Field(min_length=1, max_length=4000)
    turn_id: str = Field(max_length=128)
    cadence_snapshot: CadenceSnapshot
    memories: list[MemoryItem] = Field(default_factory=list, max_length=200)
    recent_turns: list[ChatTurn] = Field(default_factory=list, max_length=20)
    mode: Literal["chat", "onboarding"] = "chat"
    workflow_stage: WorkflowStage = "context_gathering"


class ChatResponse(BaseModel):
    reply: str
    abstained: bool = False
    workflow_stage: WorkflowStage
    proposed_actions: list[PendingAction] = Field(default_factory=list)
    updated_memories: list[MemoryItem] = Field(default_factory=list)