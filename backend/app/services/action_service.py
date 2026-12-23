from datetime import date as dt_date
from app.schemas.actions import (
    ArchiveAreaAction,
    ArchiveHabitAction,
    CreateAreaAction,
    CreateHabitAction,
    CreateTaskAction,
    PendingAction,
    ProposedAction,
    RescheduleTaskAction,
    SkipHabitAction,
    UpdateHabitAction,
)
from app.schemas.cadence import CadenceSnapshot


def _cadence_weekday(iso_date: str) -> int:
    """Convert YYYY-MM-DD to Cadence weekday (0=Sun .. 6=Sat)."""
    return (dt_date.fromisoformat(iso_date).weekday() + 1) % 7

def normalize(text):
    return text.strip().lower().replace(" ", "_")

class ActionService:
    def validate_action(
        self,
        action: ProposedAction,
        snapshot: CadenceSnapshot,
        occupied_slots: set[tuple[str, str]] | None = None,
        pending_area_names: set[str] | None = None,
    ) -> list[str]:
        """Return a list of deterministic validation error messages (empty = valid)."""
        active_areas = {a.id: a for a in snapshot.areas if a.archived_at is None}
        active_habits = {h.id: h for h in snapshot.habits if h.archived_at is None}
        uncompleted_tasks = {t.id: t for t in snapshot.tasks if t.completed_at is None}
        pending_names = pending_area_names or set()
        area_valid = lambda ref: ref in active_areas or normalize(ref) in pending_names

        errors = []
        match action:
            case CreateAreaAction():
                for id, area in active_areas.items():
                    if normalize(action.name) == normalize(area.name):
                        errors.append(f"Area already exists. ID: {id}")
                        break
                if normalize(action.name) in pending_names:
                    errors.append(f"Duplicate area in batch: {action.name}")
            case ArchiveAreaAction():
                if action.area_id not in active_areas:
                    errors.append(f"No active area with id {action.area_id}")

            case CreateHabitAction():
                if not area_valid(action.area_id):
                    errors.append(f"{action.area_id} not in active areas")
                if action.area_id in active_areas:
                    for id, habit in active_habits.items():
                        if action.area_id == habit.area_id and normalize(action.name) == normalize(habit.name):
                            errors.append(f"Habit already exists. ID: {habit.id}")
                            break
                        
            case UpdateHabitAction():
                if action.habit_id not in active_habits:
                    errors.append(f"Habit not in active habits")
                else:
                    if not action.name and not action.target and not action.schedule and not action.note:
                        errors.append(f"No fields present in proposed habit")

            case ArchiveHabitAction() | SkipHabitAction():
                if action.habit_id not in active_habits:
                    errors.append(f"Habit not in active habits")

            case CreateTaskAction():
                if not area_valid(action.area_id):
                    errors.append(f"Area {action.area_id} not in active areas")
                if action.habit_id is not None and action.habit_id not in active_habits:
                    errors.append(f"Habit {action.habit_id} not in active habits")
                if snapshot.rest_day_enabled and _cadence_weekday(action.date) == snapshot.rest_day_weekday:
                    errors.append(f"Task cannot be created on rest day")
                if action.time is not None and occupied_slots is not None:
                    for slot in occupied_slots:
                        if (action.date, action.time) == slot:
                            errors.append(f"Slot {slot} occupied ")
                            break

            case RescheduleTaskAction():
                all_tasks = {t.id: t for t in snapshot.tasks}
                if action.task_id not in all_tasks:
                    errors.append(f"Task {action.task_id} not in tasks")
                if snapshot.rest_day_enabled and _cadence_weekday(action.new_date) == snapshot.rest_day_weekday:
                    errors.append(f"Task cannot be created on rest day")
                if action.new_time and occupied_slots:
                    for slot in occupied_slots:
                        if (action.new_date, action.new_time) == slot:
                            errors.append(f"Slot {slot} occupied")
                            break
        return errors

    def validate_batch(
        self,
        actions: list[ProposedAction],
        snapshot: CadenceSnapshot,
        rationales: list[str] | None = None,
    ) -> list[PendingAction]:
        """Validate a batch of proposals sequentially, tracking newly occupied time slots."""
        results: list[PendingAction] = []
        uncompleted_tasks = {t.id: t for t in snapshot.tasks if t.completed_at is None and t.time is not None}
        occupied_slots: set[tuple[str, str]] = set()
        pending_area_names: set[str] = set()
        for id, task in uncompleted_tasks.items():
            if task.time is not None:
                occupied_slots.add((task.date, task.time))
        for i, action in enumerate(actions):
            errors = self.validate_action(action, snapshot, occupied_slots, pending_area_names)
            if errors:
                action = PendingAction(
                    status = "validation_failed",
                    action = action,
                    validation_errors= errors,
                    rationale = rationales[i] if rationales is not None and i<len(rationales) else "No rationale"
                )
            else:
                if isinstance(action, CreateAreaAction):
                    pending_area_names.add(normalize(action.name))
                if isinstance(action, CreateTaskAction) and action.time is not None:
                    occupied_slots.add((action.date, action.time))
                if isinstance(action,RescheduleTaskAction) and action.new_time is not None:
                    occupied_slots.add((action.new_date, action.new_time))
                action = PendingAction(
                    status="pending",
                    rationale=rationales[i] if rationales is not None and i<len(rationales) else "No rationale",
                    action = action,
                )   
            results.append(action)
        return results