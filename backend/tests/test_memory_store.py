from app.schemas.memory import MemoryItem, MemoryProvenance
from app.schemas.cadence import CadenceSnapshot
from app.schemas.chat import ChatRequest
from app.storage.memory_store import InMemoryStore


def _make_memory(
    subject_key: str = "knee_injury",
    content: str = "Avoid running this week",
    status: str = "active",
    superseded_by: str | None = None,
) -> MemoryItem:
    return MemoryItem(
        category="constraint",
        subject_key=subject_key,
        content=content,
        provenance=MemoryProvenance(source="chat", turn_id="t1"),
        confidence=0.9,
        scope="short_term",
        status=status,
        superseded_by=superseded_by,
    )


def test_chat_request_defaults():
    req = ChatRequest(
        message="What should I do today?",
        turn_id="t1",
        cadence_snapshot=CadenceSnapshot(today="2026-12-14"),
    )
    assert req.mode == "chat"
    assert req.workflow_stage == "context_gathering"
    assert req.memories == []


def test_in_memory_store_crud():
    m1 = _make_memory(subject_key="knee_injury", content="No running")
    store = InMemoryStore(initial_items=[m1])

    all_items = store.list_all()
    assert len(all_items) == 1
    assert isinstance(all_items[0], MemoryItem)
    assert all_items[0].id == m1.id

    assert store.get_by_id(m1.id) == m1
    assert store.get_by_id("missing-id") is None

    m2 = _make_memory(subject_key="sleep_goal", content="Sleep 8h")
    store.upsert(m2)
    assert len(store.list_all()) == 2

    assert store.delete(m1.id) is True
    assert store.delete(m1.id) is False
    assert store.get_by_id(m1.id) is None


def test_find_active_by_subject_filters_inactive_and_normalizes():
    active = _make_memory(subject_key="knee_injury", status="active")
    superseded = _make_memory(
        subject_key="knee_injury", status="superseded", superseded_by=active.id
    )
    other = _make_memory(subject_key="diet_pref", status="active")

    store = InMemoryStore(initial_items=[active, superseded, other])
    matches = store.find_active_by_subject("  Knee Injury  ")

    assert len(matches) == 1
    assert matches[0].id == active.id
