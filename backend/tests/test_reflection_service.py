from app.schemas.cadence import (
    AreaSnapshot,
    CadenceSnapshot,
    DailySchedule,
    HabitSnapshot,
    LogSnapshot,
    ProposalFeedback,
    TaskSnapshot,
)
from app.services.reflection_service import ReflectionService, _time_bucket


def test_time_buckets_cover_all_24_hours():
    assert _time_bucket("00:00") == "night"
    assert _time_bucket("04:59") == "night"
    assert _time_bucket("05:00") == "morning"
    assert _time_bucket("11:59") == "morning"
    assert _time_bucket("12:00") == "afternoon"
    assert _time_bucket("16:59") == "afternoon"
    assert _time_bucket("17:00") == "evening"
    assert _time_bucket("23:59") == "evening"


def test_reflection_empty_snapshot_defaults():
    svc = ReflectionService()
    summary = svc.analyze(CadenceSnapshot(today="2026-12-21"))

    assert summary.task_completion_rate == 0.0
    assert summary.habit_completion_rates == {}
    assert summary.missed_time_windows == []
    assert summary.proposal_acceptance_rate == 1.0
    assert summary.frequently_rejected_actions == []


def test_reflection_computes_rates_missed_windows_and_feedback():
    snap = CadenceSnapshot(
        today="2026-12-21",
        areas=[AreaSnapshot(id="a1", name="Fitness", color="sage")],
        habits=[
            HabitSnapshot(
                id="h1",
                area_id="a1",
                name="Run",
                tracking="check",
                schedule=DailySchedule(type="daily"),
                starts_on="2026-12-01",
            ),
            HabitSnapshot(
                id="h2",
                area_id="a1",
                name="Stretch",
                tracking="check",
                schedule=DailySchedule(type="daily"),
                starts_on="2026-12-01",
            ),
        ],
        tasks=[
            # 3 morning tasks, 0 completed -> morning missed (< 50%)
            TaskSnapshot(id="t1", area_id="a1", date="2026-12-19", title="Run", time="06:30"),
            TaskSnapshot(id="t2", area_id="a1", date="2026-12-20", title="Run", time="07:00"),
            TaskSnapshot(id="t3", area_id="a1", date="2026-12-21", title="Run", time="08:00"),
            # 2 evening tasks, 2 completed -> evening OK
            TaskSnapshot(id="t4", area_id="a1", date="2026-12-19", title="Read", time="20:00", completed_at=1),
            TaskSnapshot(id="t5", area_id="a1", date="2026-12-20", title="Read", time="23:15", completed_at=2),
        ],
        recent_logs=[
            LogSnapshot(habit_id="h1", date="2026-12-21", completed=True),
            LogSnapshot(habit_id="h1", date="2026-12-20", completed=True),
            # Outside 14-day window (2026-12-08..2026-12-21): should be ignored
            LogSnapshot(habit_id="h1", date="2026-12-01", completed=True),
            # Incomplete log: should not count
            LogSnapshot(habit_id="h2", date="2026-12-21", completed=False),
        ],
        proposal_feedback=[
            ProposalFeedback(action_type="skip_habit", outcome="approved"),
            ProposalFeedback(action_type="create_task", outcome="rejected"),
            ProposalFeedback(action_type="create_task", outcome="modified"),
            ProposalFeedback(action_type="update_habit", outcome="rejected"),
        ],
    )

    summary = ReflectionService().analyze(snap, window_days=14)

    assert summary.task_completion_rate == 2 / 5
    assert summary.habit_completion_rates["h1"] == 2 / 14
    assert summary.habit_completion_rates["h2"] == 0.0
    assert summary.missed_time_windows == ["morning"]
    assert summary.proposal_acceptance_rate == 1 / 4
    assert summary.frequently_rejected_actions == ["create_task"]

    prompt_text = summary.to_prompt_summary()
    assert "40%" in prompt_text
    assert "morning" in prompt_text
    assert "create_task" in prompt_text
