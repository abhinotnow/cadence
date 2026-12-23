import logging
from datetime import datetime, timezone

logger = logging.getLogger(__name__)

from app.providers.base import LLMOutputError, LLMProvider, LLMProviderError
from app.schemas.actions import PendingAction
from app.schemas.chat import ChatRequest, ChatResponse, WorkflowStage
from app.schemas.memory import MemoryItem, MemoryProvenance
from app.services.action_service import ActionService
from app.services.context_builder import ContextBuilder
from app.services.memory_service import MemoryService
from app.services.retrieval_service import RetrievalService
from app.services.reflection_service import ReflectionService
from app.storage.memory_store import MemoryStore


class WorkflowOrchestrator:
    def __init__(
        self,
        store: MemoryStore,
        memory_service: MemoryService,
        context_builder: ContextBuilder,
        action_service: ActionService,
        llm_provider: LLMProvider,
        retrieval_service: RetrievalService | None = None,
        reflection_service: ReflectionService | None = None
    ) -> None:
        self._store = store
        self._memory_service = memory_service
        self._context_builder = context_builder
        self._action_service = action_service
        self._llm_provider = llm_provider
        self._retrieval_service = retrieval_service
        self._reflection_service = reflection_service

    def _resolve_next_stage(
        self,
        request: ChatRequest,
        abstained: bool,
        llm_stage: WorkflowStage,
        pending_actions: list[PendingAction],
    ) -> WorkflowStage:
        if abstained == True:
            if request.mode == "onboarding":
                return "onboarding"
            else:
                return "context_gathering"
        for action in pending_actions:
            if action.status == "pending":
                return "awaiting_approval"
        if llm_stage == "awaiting_approval":
            return "context_gathering"
        else:
            return llm_stage
        

    def run_turn(
        self,
        request: ChatRequest,
        history_summary: str | None = None,
        now: datetime | None = None,
    ) -> ChatResponse:
        current_time = now or datetime.now(timezone.utc)
        stale_memories = self._memory_service.expire_stale(now=current_time)

        if self._retrieval_service is not None:
            retrieved = self._retrieval_service.retrieve(
                query = request.message,
                now = current_time,
                touch_access=True
            ).items
        else:
            retrieved = self._store.list_all()

        if self._reflection_service is not None:
            if request.cadence_snapshot.tasks or request.cadence_snapshot.recent_logs or request.cadence_snapshot.proposal_feedback:
                reflection_text = self._reflection_service.analyze(request.cadence_snapshot).to_prompt_summary()
                history_summary = f"{history_summary}\n{reflection_text}" if history_summary else reflection_text
        all_subject_keys = [
            m.subject_key
            for m in self._store.list_all()
            if m.status == "active" and m.shareable
        ]
        context = self._context_builder.build(
            request=request,
            memories=retrieved,
            now=current_time,
            history_summary=history_summary,
            preserve_order=(self._retrieval_service is not None),
            all_subject_keys=all_subject_keys,
        )
        try:
            response = self._llm_provider.generate(
                context.system_prompt,
                context.user_prompt,
                messages=context.messages,
            )
        except LLMProviderError as e:
            logger.warning("LLMProviderError in run_turn: %s", e)
            return ChatResponse(
                reply=str(e),
                abstained=True,
                proposed_actions=[],
                updated_memories=stale_memories,
                workflow_stage=request.workflow_stage,
            )
        except LLMOutputError as e:
            logger.warning("LLMOutputError in run_turn: %s", e)
            return ChatResponse(
                reply= "Sorry, I had trouble structuring that response. Could you try rephrasing?",
                abstained = True,
                proposed_actions=[],
                updated_memories= stale_memories,
                workflow_stage= request.workflow_stage
            )
        modified_memories = self._memory_service.ingest_candidates(response.memory_candidates,
                                                                    provenance = MemoryProvenance(
                                                                        source = request.mode,
                                                                        turn_id = request.turn_id,
                                                                    ), now=current_time)
        touched_memories = retrieved if self._retrieval_service is not None else []
        updated_mems = {m.id:m for m in stale_memories + touched_memories + modified_memories}
        if response.abstained == True:
            pending_actions = []
        else:
            pending_actions = self._action_service.validate_batch(
                actions=response.proposed_actions,
                snapshot=request.cadence_snapshot,
                rationales=response.rationales or None,
            )
        next_workflow_stage = self._resolve_next_stage(request, abstained= response.abstained, llm_stage = response.next_stage, pending_actions = pending_actions)

        return ChatResponse(
            reply = response.reply,
            abstained = response.abstained,
            workflow_stage= next_workflow_stage,
            updated_memories = list(updated_mems.values()),
            proposed_actions = pending_actions
        )