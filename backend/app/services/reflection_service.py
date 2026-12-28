from collections import Counter
from datetime import date as dt_date, timedelta, datetime
from pydantic import BaseModel, Field

from app.schemas.cadence import CadenceSnapshot


class ReflectionSummary(BaseModel):
    task_completion_rate: float = 0.0
    habit_completion_rates: dict[str, float] = Field(default_factory=dict)
    missed_time_windows: list[str] = Field(default_factory=list)
    proposal_acceptance_rate: float = 1.0
    frequently_rejected_actions: list[str] = Field(default_factory=list)

    def to_prompt_summary(self) -> str:
        lines = [
            f"Task completion rate: {self.task_completion_rate:.0%}",
            f"Proposal acceptance rate: {self.proposal_acceptance_rate:.0%}",
        ]
        if self.missed_time_windows:
            lines.append("Frequently missed time windows: " + ", ".join(self.missed_time_windows))
        if self.frequently_rejected_actions:
            lines.append("Frequently rejected/modified actions: " + ", ".join(self.frequently_rejected_actions))
        return "\n".join(lines)
    
def _time_bucket(hhmm: str) -> str:
    parsed = datetime.strptime(hhmm, "%H:%M")
    hour = parsed.hour
    if hour in range(5,12):
        return "morning"
    elif hour in range(12,17):
        return "afternoon"
    elif hour in range(17,24):
        return "evening"
    elif hour in range(0,5):
        return "night"
    else:
        raise ValueError("Hour must be in range 0-23")

class ReflectionService:
    def analyze(
        self, snapshot: CadenceSnapshot, window_days: int = 14
    ) -> ReflectionSummary:
        today = dt_date.fromisoformat(snapshot.today)
        tasks = snapshot.tasks
        task_completion_rate = 0.0
        if tasks:
            for task in tasks:
                if task.completed_at is not None:
                    task_completion_rate += 1.0
            task_completion_rate = task_completion_rate/len(tasks)
        active_habits = {habit.id:habit for habit in snapshot.habits if habit.archived_at is None}
        habit_completion_rate = {hid: 0.0 for hid in active_habits}
        for log in snapshot.recent_logs:
            start = today - timedelta(days=window_days-1)
            if log.habit_id in active_habits and log.completed == True and start<= dt_date.fromisoformat(log.date) <= today:
                if log.habit_id in habit_completion_rate:
                    habit_completion_rate[log.habit_id] += 1.0
                else:
                    habit_completion_rate[log.habit_id] = 1.0
        for hid, count in habit_completion_rate.items():
            schedule = active_habits[hid].schedule
            if schedule.type == "weekly":
                expected = max(1.0, schedule.count * (window_days / 7.0))
            elif schedule.type == "days":
                expected = max(1.0, len(schedule.days) * (window_days / 7.0))
            elif schedule.type == "none":
                expected = max(1.0, count)
            else:
                expected = float(max(1, window_days))
            habit_completion_rate[hid] = min(count / expected, 1.0)
        total_by_bucket = Counter()
        completed_by_bucket = Counter()
        for task in tasks:
            if task.time is not None:
                total_by_bucket[_time_bucket(task.time)] += 1
                if task.completed_at is not None:
                    completed_by_bucket[_time_bucket(task.time)] += 1
        missed_time_window = sorted(
            bucket for bucket, total in total_by_bucket.items()
            if total>=2 and (completed_by_bucket[bucket]/total<0.5)
        )
        bad_actions = Counter()
        if snapshot.proposal_feedback:
            approved_count = 0.0
            for pf in snapshot.proposal_feedback:
                if pf.outcome == "approved":
                    approved_count += 1.0
                else:
                    bad_actions[pf.action_type] += 1
            approved_count = approved_count/len(snapshot.proposal_feedback)
        else:
            approved_count = 1.0
        frequently_rejected_action = sorted(
            action for action,total in bad_actions.items() if total>=2
        )
        return ReflectionSummary(
            task_completion_rate=task_completion_rate,
            habit_completion_rates=habit_completion_rate,
            missed_time_windows=missed_time_window,
            proposal_acceptance_rate=approved_count,
            frequently_rejected_actions=frequently_rejected_action
        )