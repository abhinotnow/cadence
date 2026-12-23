from app.schemas.actions import (
    ArchiveAreaAction,
    ArchiveHabitAction,
    CreateAreaAction,
    CreateHabitAction,
    CreateTaskAction,
    RescheduleTaskAction,
    SkipHabitAction,
    UpdateHabitAction,
)
from app.schemas.cadence import (
    AreaSnapshot,
    CadenceSnapshot,
    DailySchedule,
    HabitSnapshot,
    TaskSnapshot,
)
from app.services.action_service import ActionService


def _snapshot(rest_day_enabled: bool = False, rest_day_weekday: int = 0) -> CadenceSnapshot:
    return CadenceSnapshot(
        today="2026-12-16",
        areas=[
            AreaSnapshot(id="a1", name="Fitness", color="sage"),
            AreaSnapshot(id="a_arch", name="Old", color="blue", archived_at="2026-12-01"),
        ],
        habits=[
            HabitSnapshot(
                id="h1",
                area_id="a1",
                name="Morning Run",
                tracking="check",
                schedule=DailySchedule(type="daily"),
                starts_on="2026-12-01",
            ),
            HabitSnapshot(
                id="h_arch",
                area_id="a1",
                name="Old Habit",
                tracking="check",
                schedule=DailySchedule(type="daily"),
                starts_on="2026-11-01",
                archived_at="2026-12-01",
            ),
        ],
        tasks=[
            TaskSnapshot(
                id="t1",
                area_id="a1",
                habit_id="h1",
                date="2026-12-16",
                title="Morning Run",
                time="07:00",
            ),
            TaskSnapshot(
                id="t_done",
                area_id="a1",
                date="2026-12-16",
                title="Done Task",
                time="08:00",
                completed_at=1700000000,
            ),
        ],
        rest_day_enabled=rest_day_enabled,
        rest_day_weekday=rest_day_weekday,
    )


def test_duplicate_area_and_habit_and_missing_ids():
    svc = ActionService()
    snap = _snapshot()

    assert svc.validate_action(CreateAreaAction(action_type="create_area", name=" fitness "), snap)
    assert svc.validate_action(CreateAreaAction(action_type="create_area", name="Learning"), snap) == []

    assert svc.validate_action(ArchiveAreaAction(action_type="archive_area", area_id="a_arch", archived_at="2026-12-16"), snap)
    assert svc.validate_action(
        CreateHabitAction(
            action_type="create_habit",
            area_id="missing",
            name="Swim",
            tracking="check",
            schedule=DailySchedule(type="daily"),
            starts_on="2026-12-16",
        ),
        snap,
    )
    assert svc.validate_action(
        CreateHabitAction(
            action_type="create_habit",
            area_id="a1",
            name="morning run",
            tracking="check",
            schedule=DailySchedule(type="daily"),
            starts_on="2026-12-16",
        ),
        snap,
    )


def test_update_archive_and_skip_habit():
    svc = ActionService()
    snap = _snapshot()

    # Partial update (schedule only) should succeed
    assert (
        svc.validate_action(
            UpdateHabitAction(
                action_type="update_habit",
                habit_id="h1",
                effective_from="2026-12-17",
                schedule=DailySchedule(type="daily"),
            ),
            snap,
        )
        == []
    )
    # Empty no-op update should fail
    assert svc.validate_action(
        UpdateHabitAction(action_type="update_habit", habit_id="h1", effective_from="2026-12-17"),
        snap,
    )
    # Archived habit cannot be skipped or archived
    assert svc.validate_action(
        SkipHabitAction(action_type="skip_habit", habit_id="h_arch", date="2026-12-16"),
        snap,
    )
    assert svc.validate_action(
        ArchiveHabitAction(action_type="archive_habit", habit_id="h1", archived_at="2026-12-16"),
        snap,
    ) == []


def test_rest_day_and_batch_slot_conflict_detection():
    # 2026-12-20 is a Sunday (Cadence weekday = 0)
    svc = ActionService()
    snap = _snapshot(rest_day_enabled=True, rest_day_weekday=0)

    actions = [
        # 1. Valid standalone task at 09:00 (unscheduled habit_id=None)
        CreateTaskAction(action_type="create_task", area_id="a1", date="2026-12-16", title="Stretch", time="09:00"),
        # 2. Conflicts with #1 in the same batch!
        CreateTaskAction(action_type="create_task", area_id="a1", date="2026-12-16", title="Yoga", time="09:00"),
        # 3. Conflicts with completed task t_done at 08:00? NO, t_done is completed so 08:00 is free!
        CreateTaskAction(action_type="create_task", area_id="a1", date="2026-12-16", title="Read", time="08:00"),
        # 4. Lands on Sunday rest day -> should fail
        RescheduleTaskAction(action_type="reschedule_task", task_id="t1", new_date="2026-12-20", new_time="10:00"),
        # 5. Missing task_id -> should fail
        RescheduleTaskAction(action_type="reschedule_task", task_id="missing", new_date="2026-12-17", new_time="10:00"),
    ]

    results = svc.validate_batch(actions, snap, rationales=["Slot 9am", "Double book"])
    assert [r.status for r in results] == [
        "pending",
        "validation_failed",
        "pending",
        "validation_failed",
        "validation_failed",
    ]
    assert results[0].rationale == "Slot 9am"
    assert results[2].rationale == "No rationale"


def test_batch_allows_habits_and_tasks_for_pending_area():
    svc = ActionService()
    snap = _snapshot()

    actions = [
        CreateAreaAction(action_type="create_area", name="Health & Fitness", color="teal"),
        CreateAreaAction(action_type="create_area", name="health & fitness", color="blue"),
        CreateHabitAction(
            action_type="create_habit",
            area_id="Health & Fitness",
            name="Meditate",
            tracking="check",
            schedule=DailySchedule(type="daily"),
            starts_on="2026-12-16",
        ),
        CreateTaskAction(
            action_type="create_task",
            area_id="Health & Fitness",
            date="2026-12-16",
            title="Outline routine",
            time="18:00",
        ),
    ]

    results = svc.validate_batch(actions, snap)
    assert [r.status for r in results] == [
        "pending",
        "validation_failed",
        "pending",
        "pending",
    ]
