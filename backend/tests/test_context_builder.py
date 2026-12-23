from datetime import datetime, timedelta, timezone

from app.schemas.cadence import AreaSnapshot, CadenceSnapshot, DailySchedule, HabitSnapshot
from app.schemas.chat import ChatRequest
from app.schemas.memory import MemoryItem, MemoryProvenance
from app.services.context_builder import ContextBuilder


def _mem(
    subject_key: str,
    content: str,
    scope: str = "global",
    status: str = "active",
    shareable: bool = True,
    reinforcement_count: int = 1,
    confidence: float = 0.9,
    valid_from: datetime | None = None,
    valid_until: datetime | None = None,
    superseded_by: str | None = None,
) -> MemoryItem:
    t0 = datetime(2026, 12, 14, 10, 0, tzinfo=timezone.utc)
    return MemoryItem(
        category="constraint" if scope == "short_term" else "preference",
        subject_key=subject_key,
        content=content,
        provenance=MemoryProvenance(source="chat", turn_id="t1"),
        confidence=confidence,
        scope=scope,
        reinforcement_count=reinforcement_count,
        created_at=t0,
        valid_from=valid_from or t0,
        valid_until=valid_until,
        status=status,
        superseded_by=superseded_by,
        shareable=shareable,
    )


def _request(with_habit: bool = True) -> ChatRequest:
    areas = [
        AreaSnapshot(id="a1", name="Fitness", color="sage"),
        AreaSnapshot(id="a2", name="Old Area", color="blue", archived_at="2026-12-01"),
    ]
    habits = (
        [
            HabitSnapshot(
                id="h1",
                area_id="a1",
                name="Morning Run",
                tracking="check",
                schedule=DailySchedule(type="daily"),
                starts_on="2026-12-01",
            ),
            HabitSnapshot(
                id="h2",
                area_id="a1",
                name="Archived Habit",
                tracking="check",
                schedule=DailySchedule(type="daily"),
                starts_on="2026-11-01",
                archived_at="2026-12-05",
            ),
        ]
        if with_habit
        else []
    )
    return ChatRequest(
        message="Plan my day",
        turn_id="t1",
        cadence_snapshot=CadenceSnapshot(
            today="2026-12-15",
            areas=areas,
            habits=habits,
        ),
    )


def test_memcon_and_temporal_filtering_and_archived_exclusion():
    now = datetime(2026, 12, 15, 10, 0, tzinfo=timezone.utc)
    past = now - timedelta(hours=1)
    future = now + timedelta(days=2)

    memories = [
        _mem("valid_pref", "Prefers outdoor cardio", scope="global"),
        _mem("private_note", "Secret medical info", shareable=False),
        _mem("old_pref", "Used to run at 5am", status="superseded", superseded_by="m-new"),
        _mem("expired_trip", "In Tokyo", scope="short_term", valid_until=past),
        _mem("future_trip", "Trip next week", scope="short_term", valid_from=future),
    ]

    builder = ContextBuilder(max_tokens=2000)
    ctx = builder.build(_request(), memories, now=now)

    assert ctx.included_memory_ids == [memories[0].id]
    assert "Prefers outdoor cardio" in ctx.user_prompt
    assert "Secret medical info" not in ctx.user_prompt
    assert "Used to run at 5am" not in ctx.user_prompt
    assert "In Tokyo" not in ctx.user_prompt
    assert "Trip next week" not in ctx.user_prompt
    assert "Old Area" not in ctx.user_prompt
    assert "Archived Habit" not in ctx.user_prompt
    assert ctx.low_context_coverage is False


def test_selective_abstention_when_no_context():
    builder = ContextBuilder()
    ctx = builder.build(_request(with_habit=False), memories=[])

    assert ctx.low_context_coverage is True
    assert "SELECTIVE ABSTENTION" in ctx.system_prompt


def test_token_budget_prioritizes_short_term_and_drops_summary():
    now = datetime(2026, 12, 15, 10, 0, tzinfo=timezone.utc)
    short_mem = _mem("knee", "Avoid high impact running", scope="short_term")
    long_mem_1 = _mem("goal_1", "Build steady 3x weekly cardio routine " * 3, scope="long_term", reinforcement_count=3)
    long_mem_2 = _mem("goal_2", "Read 20 pages of non-fiction every night " * 3, scope="global", reinforcement_count=1)

    req = _request()
    # Calculate base cost so only short_mem + long_mem_1 fit, dropping long_mem_2 & summary
    probe = ContextBuilder(max_tokens=5000).build(req, [short_mem], now=now)
    tight_budget = probe.estimated_tokens + 25

    ctx = ContextBuilder(max_tokens=tight_budget).build(
        req,
        [long_mem_2, long_mem_1, short_mem],
        history_summary="Long historical summary that should be dropped first. " * 6,
        now=now,
    )

    assert short_mem.id in ctx.included_memory_ids
    assert long_mem_2.id in ctx.dropped_memory_ids
    assert "History Summary:" not in ctx.user_prompt
    assert ctx.estimated_tokens <= tight_budget


def test_custom_token_counter():
    builder = ContextBuilder(max_tokens=500, token_counter=lambda text: len(text.split()))
    assert builder.estimate_tokens("one two three") == 3
