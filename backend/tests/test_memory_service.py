from datetime import datetime, timedelta, timezone

from app.schemas.memory import MemoryCandidate, MemoryProvenance
from app.services.memory_service import MemoryService
from app.storage.memory_store import InMemoryStore


def _prov(turn_id: str = "t1") -> MemoryProvenance:
    return MemoryProvenance(source="chat", turn_id=turn_id)


def test_confidence_gate_filters_chitchat():
    store = InMemoryStore()
    service = MemoryService(store, min_confidence=0.6)

    mutated = service.ingest_candidates(
        [
            MemoryCandidate(
                category="preference",
                subject_key="coffee",
                content="Likes iced coffee",
                confidence=0.4,
            )
        ],
        _prov(),
    )
    assert mutated == []
    assert store.list_all() == []


def test_add_reinforce_and_idempotency():
    t0 = datetime(2026, 12, 14, 10, 0, tzinfo=timezone.utc)
    t1 = t0 + timedelta(days=2)
    t2 = t0 + timedelta(days=5)

    store = InMemoryStore()
    service = MemoryService(store)

    # 1. Initial add
    first = service.ingest_candidates(
        [
            MemoryCandidate(
                category="constraint",
                subject_key="knee_injury",
                content="Avoid running this week.",
                scope="short_term",
                operation="add",
                confidence=0.8,
            )
        ],
        _prov("t1"),
        now=t0,
    )
    assert len(first) == 1
    assert first[0].reinforcement_count == 1

    # 2. Explicit reinforce with different wording
    second = service.ingest_candidates(
        [
            MemoryCandidate(
                category="constraint",
                subject_key="knee_injury",
                content="Still resting my knee",
                scope="short_term",
                operation="reinforce",
                confidence=0.95,
            )
        ],
        _prov("t2"),
        now=t1,
    )
    assert len(second) == 1
    assert second[0].id == first[0].id
    assert second[0].reinforcement_count == 2
    assert second[0].confidence == 0.95
    assert second[0].last_accessed_at == t1

    # 3. Duplicate "add" with identical normalized text should reinforce, not supersede
    third = service.ingest_candidates(
        [
            MemoryCandidate(
                category="constraint",
                subject_key="knee_injury",
                content="avoid running this week",
                scope="short_term",
                operation="add",
                confidence=0.85,
            )
        ],
        _prov("t3"),
        now=t2,
    )
    assert len(third) == 1
    assert third[0].id == first[0].id
    assert third[0].reinforcement_count == 3
    assert len(store.find_active_by_subject("knee_injury")) == 1


def test_reinforce_empty_subject_falls_back_to_create():
    store = InMemoryStore()
    service = MemoryService(store)

    mutated = service.ingest_candidates(
        [
            MemoryCandidate(
                category="goal",
                subject_key="marathon",
                content="Run a half marathon in October",
                operation="reinforce",
                confidence=0.9,
            )
        ],
        _prov(),
    )
    assert len(mutated) == 1
    assert mutated[0].status == "active"
    assert mutated[0].reinforcement_count == 1


def test_supersede_and_conflicting_add():
    t0 = datetime(2026, 12, 14, 10, 0, tzinfo=timezone.utc)
    t1 = t0 + timedelta(days=1)

    store = InMemoryStore()
    service = MemoryService(store)

    added = service.ingest_candidates(
        [
            MemoryCandidate(
                category="preference",
                subject_key="workout_time",
                content="Prefers 7am workouts",
                operation="add",
                confidence=0.9,
            )
        ],
        _prov("t1"),
        now=t0,
    )
    old_id = added[0].id

    # Conflicting "add" should supersede old_id automatically
    updated = service.ingest_candidates(
        [
            MemoryCandidate(
                category="preference",
                subject_key="workout_time",
                content="Switched to 6pm workouts",
                operation="add",
                confidence=0.9,
            )
        ],
        _prov("t2"),
        now=t1,
    )
    assert len(updated) == 2
    old_record = store.get_by_id(old_id)
    active = store.find_active_by_subject("workout_time")
    assert len(active) == 1
    assert active[0].content == "Switched to 6pm workouts"
    assert old_record is not None
    assert old_record.status == "superseded"
    assert old_record.superseded_by == active[0].id


def test_expire_stale():
    t0 = datetime(2026, 12, 14, 10, 0, tzinfo=timezone.utc)
    t_past = t0 + timedelta(days=1)
    t_future = t0 + timedelta(days=10)
    check_time = t0 + timedelta(days=3)

    store = InMemoryStore()
    service = MemoryService(store)

    service.ingest_candidates(
        [
            MemoryCandidate(
                category="constraint",
                subject_key="travel_trip",
                content="Traveling in Tokyo",
                scope="short_term",
                confidence=0.9,
                valid_until=t_past,
            ),
            MemoryCandidate(
                category="goal",
                subject_key="reading_goal",
                content="Read 12 books",
                scope="long_term",
                confidence=0.9,
                valid_until=t_future,
            ),
        ],
        _prov(),
        now=t0,
    )

    expired = service.expire_stale(now=check_time)
    assert len(expired) == 1
    assert expired[0].subject_key == "travel_trip"
    assert expired[0].status == "expired"
    assert len(store.find_active_by_subject("travel_trip")) == 0
    assert len(store.find_active_by_subject("reading_goal")) == 1
