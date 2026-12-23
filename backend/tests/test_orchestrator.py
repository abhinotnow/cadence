from datetime import datetime, timedelta, timezone

from app.providers.base import LLMResult
from app.providers.mock_provider import MockLLMProvider
from app.schemas.actions import CreateTaskAction
from app.schemas.cadence import AreaSnapshot, CadenceSnapshot, ProposalFeedback, TaskSnapshot
from app.schemas.chat import ChatRequest
from app.schemas.memory import MemoryCandidate, MemoryItem, MemoryProvenance
from app.services.action_service import ActionService
from app.services.context_builder import ContextBuilder
from app.services.memory_service import MemoryService
from app.services.orchestrator import WorkflowOrchestrator
from app.services.reflection_service import ReflectionService
from app.services.retrieval_service import RetrievalService
from app.storage.memory_store import InMemoryStore


def _build_orchestrator(
    mock: MockLLMProvider,
    initial_memories: list[MemoryItem] | None = None,
    with_retrieval: bool = False,
    with_reflection: bool = False,
) -> tuple[WorkflowOrchestrator, InMemoryStore]:
    store = InMemoryStore(initial_memories)
    return (
        WorkflowOrchestrator(
            store=store,
            memory_service=MemoryService(store),
            context_builder=ContextBuilder(max_tokens=2000),
            action_service=ActionService(),
            llm_provider=mock,
            retrieval_service=RetrievalService(store) if with_retrieval else None,
            reflection_service=ReflectionService() if with_reflection else None,
        ),
        store,
    )


def _snapshot() -> CadenceSnapshot:
    return CadenceSnapshot(
        today="2026-12-16",
        areas=[AreaSnapshot(id="a1", name="Fitness", color="sage")],
    )


def test_run_turn_expires_stale_ingests_memory_and_validates_actions():
    t0 = datetime(2026, 12, 14, 10, 0, tzinfo=timezone.utc)
    now = t0 + timedelta(days=2)

    expired_mem = MemoryItem(
        category="constraint",
        subject_key="old_trip",
        content="Out of town",
        provenance=MemoryProvenance(source="chat", turn_id="t0"),
        confidence=0.9,
        scope="short_term",
        created_at=t0,
        valid_from=t0,
        valid_until=t0 + timedelta(days=1),
    )

    llm_reply = LLMResult(
        reply="Added a light stretch task for today.",
        abstained=False,
        next_stage="plan_proposal",
        memory_candidates=[
            MemoryCandidate(
                category="preference",
                subject_key="stretch_time",
                content="Prefers stretching at 9am",
                confidence=0.9,
            )
        ],
        proposed_actions=[
            CreateTaskAction(
                action_type="create_task",
                area_id="a1",
                date="2026-12-16",
                title="Morning stretch",
                time="09:00",
            )
        ],
    )
    mock = MockLLMProvider(responses=[llm_reply])
    orch, store = _build_orchestrator(mock, [expired_mem])

    req = ChatRequest(
        message="Schedule a morning stretch for me",
        turn_id="t1",
        cadence_snapshot=_snapshot(),
        workflow_stage="context_gathering",
    )
    res = orch.run_turn(req, now=now)

    # Expired memory was deactivated BEFORE ContextBuilder ran
    assert "Out of town" not in mock.calls[0][1]
    assert res.workflow_stage == "awaiting_approval"
    assert len(res.proposed_actions) == 1
    assert res.proposed_actions[0].status == "pending"
    assert {m.subject_key for m in res.updated_memories} == {"old_trip", "stretch_time"}
    assert store.get_by_id(expired_mem.id).status == "expired"


def test_run_turn_handles_malformed_llm_json_gracefully():
    mock = MockLLMProvider(responses=["not valid json {{{"])
    orch, _ = _build_orchestrator(mock)

    req = ChatRequest(
        message="Plan my week",
        turn_id="t1",
        cadence_snapshot=_snapshot(),
        workflow_stage="context_gathering",
    )
    res = orch.run_turn(req)

    assert res.abstained is True
    assert res.proposed_actions == []
    assert res.workflow_stage == "context_gathering"


def test_run_turn_abstention_blocks_actions_and_prevents_awaiting_approval():
    llm_reply = LLMResult(
        reply="Could you tell me your goals first?",
        abstained=True,
        next_stage="awaiting_approval",  # LLM mistakenly tries to jump ahead
        proposed_actions=[
            CreateTaskAction(
                action_type="create_task",
                area_id="a1",
                date="2026-12-16",
                title="Guessed task",
            )
        ],
    )
    mock = MockLLMProvider(responses=[llm_reply])
    orch, _ = _build_orchestrator(mock)

    req = ChatRequest(
        message="Help me",
        turn_id="t1",
        cadence_snapshot=_snapshot(),
        mode="onboarding",
        workflow_stage="onboarding",
    )
    res = orch.run_turn(req)

    assert res.abstained is True
    assert res.proposed_actions == []
    assert res.workflow_stage == "onboarding"


def test_run_turn_with_retrieval_preserves_bm25_order_and_updates_access_and_reinforcement():
    t0 = datetime(2026, 12, 10, 10, 0, tzinfo=timezone.utc)
    now = datetime(2026, 12, 20, 10, 0, tzinfo=timezone.utc)

    tea = MemoryItem(
        category="preference",
        subject_key="tea_pref",
        content="Prefers iced green tea",
        provenance=MemoryProvenance(source="chat", turn_id="t0"),
        confidence=0.9,
        scope="global",
        reinforcement_count=5,
        created_at=t0,
        valid_from=t0,
        last_accessed_at=t0,
    )
    marathon = MemoryItem(
        category="goal",
        subject_key="marathon_goal",
        content="Training for a half marathon",
        provenance=MemoryProvenance(source="chat", turn_id="t0"),
        confidence=0.9,
        scope="global",
        reinforcement_count=1,
        created_at=t0,
        valid_from=t0,
        last_accessed_at=t0,
    )

    llm_reply = LLMResult(
        reply="Keep up the marathon prep!",
        abstained=False,
        next_stage="context_gathering",
        memory_candidates=[
            MemoryCandidate(
                category="goal",
                subject_key="marathon_goal",
                content="Still training for a half marathon",
                scope="global",
                operation="reinforce",
                confidence=0.95,
            )
        ],
    )
    mock = MockLLMProvider(responses=[llm_reply])
    orch, store = _build_orchestrator(mock, [tea, marathon], with_retrieval=True)

    res = orch.run_turn(
        ChatRequest(
            message="How is my marathon training looking?",
            turn_id="t1",
            cadence_snapshot=_snapshot(),
        ),
        now=now,
    )

    prompt = mock.calls[0][1]
    assert "Training for a half marathon" in prompt
    assert prompt.index("Training for a half marathon") < prompt.index("Prefers iced green tea")
    # Reinforced version must win over retrieved snapshot in updated_memories
    updated_marathon = next(m for m in res.updated_memories if m.subject_key == "marathon_goal")
    assert updated_marathon.reinforcement_count == 2
    assert store.get_by_id(tea.id).last_accessed_at == now


def test_run_turn_injects_reflection_summary_when_signals_exist():
    mock = MockLLMProvider(responses=[LLMResult(reply="Let's move workouts to the evening.")])
    orch, _ = _build_orchestrator(mock, with_reflection=True)

    snap = CadenceSnapshot(
        today="2026-12-21",
        areas=[AreaSnapshot(id="a1", name="Fitness", color="sage")],
        tasks=[
            TaskSnapshot(id="t1", area_id="a1", date="2026-12-20", title="Run", time="06:30"),
            TaskSnapshot(id="t2", area_id="a1", date="2026-12-21", title="Run", time="07:00"),
        ],
        proposal_feedback=[
            ProposalFeedback(action_type="create_task", outcome="rejected"),
            ProposalFeedback(action_type="create_task", outcome="rejected"),
        ],
    )
    orch.run_turn(
        ChatRequest(message="Plan my week", turn_id="t1", cadence_snapshot=snap),
    )

    prompt = mock.calls[0][1]
    assert "Frequently missed time windows: morning" in prompt
    assert "Frequently rejected/modified actions: create_task" in prompt
