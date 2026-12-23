from datetime import datetime, timedelta, timezone

from app.schemas.memory import MemoryItem, MemoryProvenance
from app.services.retrieval_service import RetrievalService
from app.storage.memory_store import InMemoryStore


def _mem(
    subject_key: str,
    content: str,
    scope: str = "global",
    status: str = "active",
    shareable: bool = True,
    reinforcement_count: int = 1,
    last_accessed_at: datetime | None = None,
    valid_from: datetime | None = None,
    valid_until: datetime | None = None,
    superseded_by: str | None = None,
) -> MemoryItem:
    t0 = datetime(2026, 12, 10, 10, 0, tzinfo=timezone.utc)
    return MemoryItem(
        category="constraint" if scope == "short_term" else "preference",
        subject_key=subject_key,
        content=content,
        provenance=MemoryProvenance(source="chat", turn_id="t1"),
        confidence=0.9,
        scope=scope,
        reinforcement_count=reinforcement_count,
        created_at=t0,
        valid_from=valid_from or t0,
        valid_until=valid_until,
        last_accessed_at=last_accessed_at or t0,
        status=status,
        superseded_by=superseded_by,
        shareable=shareable,
    )


def test_retrieval_filters_inactive_private_and_expired():
    now = datetime(2026, 12, 17, 10, 0, tzinfo=timezone.utc)
    items = [
        _mem("knee_injury", "Avoid running due to knee pain", scope="short_term"),
        _mem("private_knee", "Private knee surgery note", shareable=False),
        _mem("old_knee", "Knee was fine last year", status="superseded", superseded_by="new"),
        _mem("expired_trip", "Running in Tokyo", valid_until=now - timedelta(hours=1)),
        _mem("future_trip", "Running in Osaka", valid_from=now + timedelta(days=1)),
    ]
    store = InMemoryStore(items)
    svc = RetrievalService(store)

    res = svc.retrieve("Should I go running with my knee?", top_k=5, now=now)
    assert [m.subject_key for m in res.items] == ["knee_injury"]


def test_bm25_ranks_relevant_memory_first_and_touches_access():
    t0 = datetime(2026, 12, 10, 10, 0, tzinfo=timezone.utc)
    now = datetime(2026, 12, 17, 10, 0, tzinfo=timezone.utc)

    tea = _mem("tea_pref", "Prefers iced green tea in the afternoon", reinforcement_count=5, last_accessed_at=now - timedelta(days=1))
    marathon = _mem("marathon_goal", "Training for a half marathon in October", last_accessed_at=t0)
    reading = _mem("reading_pref", "Reads 15 pages before bed", last_accessed_at=t0)

    store = InMemoryStore([tea, marathon, reading])
    svc = RetrievalService(store)

    res = svc.retrieve("How should I train for my marathon?", top_k=2, now=now, touch_access=True)
    assert len(res.items) == 2
    assert res.items[0].subject_key == "marathon_goal"
    assert res.scores[marathon.id] > res.scores[tea.id]
    # touch_access=True updates last_accessed_at in the store for selected items
    assert store.get_by_id(marathon.id).last_accessed_at == now
    assert store.get_by_id(reading.id).last_accessed_at == t0


def test_empty_store_and_empty_query():
    svc = RetrievalService(InMemoryStore())
    res = svc.retrieve("anything", top_k=5)
    assert res.items == []
    assert res.scores == {}
