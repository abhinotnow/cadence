import pytest
from pydantic import ValidationError
from app.schemas.memory import MemoryItem, MemoryProvenance
from app.schemas.cadence import DaysSchedule, RangeTarget
from app.schemas.actions import CreateAreaAction, CreateHabitAction, CreateTaskAction, PendingAction
from datetime import datetime

def test_subject_key_is_normalized():
    item = MemoryItem(
        category="constraint",
        subject_key="  Knee Injury  ",
        content="Avoid running this week",
        provenance=MemoryProvenance(source="chat", turn_id="t1"),
        confidence=0.9,
        scope = "short_term",
        reinforcement_count= 1,
    )
    assert item.subject_key == "knee_injury"

def test_blank_subject_key():
    with pytest.raises(ValueError):
        item = MemoryItem(
        category="constraint",
        subject_key="   ",
        content="Avoid running this week",
        provenance=MemoryProvenance(source="chat", turn_id="t1"),
        confidence=0.9,
        scope = "short_term",
        reinforcement_count= 1,
    )

def test_validate_lifecycle():
    with pytest.raises(ValueError):
        item = MemoryItem(
        category="constraint",
        subject_key="  Knee Injury  ",
        content="Avoid running this week",
        provenance=MemoryProvenance(source="chat", turn_id="t1"),
        confidence=0.9,
        valid_until = datetime.fromisoformat("2026-12-14"),
        valid_from = datetime.fromisoformat("2027-01-07"),
        scope = "short_term",
        reinforcement_count= 1,
    )

def test_supersede():
    with pytest.raises(ValueError):
        item = MemoryItem(
        category="constraint",
        subject_key="  Knee Injury  ",
        content="Avoid running this week",
        provenance=MemoryProvenance(source="chat", turn_id="t1"),
        confidence=0.9,
        status = "superseded",
        superseded_by= None,
        scope = "short_term",
        reinforcement_count= 1,
    )

def test_days_schedule_bounds():
    valid = DaysSchedule(type="days", days=[0, 3, 6])
    assert valid.days == [0, 3, 6]

    with pytest.raises(ValidationError):
        DaysSchedule(type="days", days=[0, 7])


def test_range_target_bounds():
    exact = RangeTarget(kind="range", min=10, max=10)
    assert exact.max == 10

    with pytest.raises(ValidationError):
        RangeTarget(kind="range", min=10, max=5)


def test_create_task_time_and_date():
    valid = CreateTaskAction(
        action_type="create_task", area_id="a1", date="2026-12-14", title="Morning run", time="07:30"
    )
    assert valid.time == "07:30"

    with pytest.raises(ValidationError):
        CreateTaskAction(action_type="create_task", area_id="a1", date="2026-12-14", title="Bad time", time="25:99")

    with pytest.raises(ValidationError):
        CreateTaskAction(action_type="create_task", area_id="a1", date="tomorrow", title="Bad date")


def test_pending_action_discriminated_union():
    area_proposal = PendingAction(
        rationale="User wants a new fitness area",
        action={
            "action_type": "create_area",
            "name": "Fitness",
            "color": "sage",
        },
    )
    assert isinstance(area_proposal.action, CreateAreaAction)

    habit_proposal = PendingAction(
        rationale="Start a manageable running habit",
        action={
            "action_type": "create_habit",
            "area_id": "a1",
            "name": "Easy Jog",
            "tracking": "number",
            "unit": "mins",
            "target": {"kind": "minimum", "min": 20},
            "schedule": {"type": "weekly", "count": 3},
            "starts_on": "2026-12-14",
        },
    )
    assert isinstance(habit_proposal.action, CreateHabitAction)

    with pytest.raises(ValidationError):
        PendingAction(
            rationale="Invalid",
            action={"action_type": "delete_everything"},
        )