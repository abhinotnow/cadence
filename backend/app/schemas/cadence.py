"""Mimic of types.ts bringing over all the fields needed for Tempo"""

from typing import Annotated, Literal, Union
from pydantic import BaseModel, Field, model_validator, field_validator

AreaColor = Literal["sage", "blue", "sand", "rose", "violet", "teal"]
Weekday = Annotated[int, Field(ge=0,le=6)]

class DailySchedule(BaseModel):
    type: Literal["daily"]


class DaysSchedule(BaseModel):
    type: Literal["days"]
    days: list[Weekday] = Field(
        min_length=1,
        description="Integer weekdays only (0=Sun, 1=Mon, 2=Tue, 3=Wed, 4=Thu, 5=Fri, 6=Sat). Never pass day names.",
    )

    @field_validator("days")
    @classmethod
    def check_days(cls, value: list) -> list:
        for day in value:
            if day<0 or day>6:
                raise ValueError("Weekday must lie in between range 0-6")
        return value


class WeeklySchedule(BaseModel):
    type: Literal["weekly"]
    count: int = Field(ge=1, le=7)


class NoSchedule(BaseModel):
    type: Literal["none"]


HabitSchedule = Annotated[
    Union[DailySchedule, DaysSchedule, WeeklySchedule, NoSchedule],
    Field(discriminator="type"),
]


class MinimumTarget(BaseModel):
    kind: Literal["minimum"]
    min: float = Field(gt=0)


class RangeTarget(BaseModel):
    kind: Literal["range"]
    min: float = Field(gt=0)
    max: float = Field(gt=0)

    @model_validator(mode="after")
    def range_valid(self) -> "RangeTarget":
        if self.max < self.min:
            raise ValueError("Max range must be greater than Min range.")
        return self

HabitTarget = Annotated[
    Union[MinimumTarget, RangeTarget],
    Field(discriminator="kind"),
]


class AreaSnapshot(BaseModel):
    id: str
    name: str
    color: AreaColor
    archived_at: str | None = None


class HabitSnapshot(BaseModel):
    id: str
    area_id: str
    name: str
    tracking: Literal["check", "number"]
    unit: str = ""
    target: HabitTarget | None = None
    schedule: HabitSchedule
    starts_on: str
    archived_at: str | None = None


class TaskSnapshot(BaseModel):
    id: str
    area_id: str
    habit_id: str | None = None
    date: str
    title: str
    time: str | None = None
    completed_at: int | None = None

class LogSnapshot(BaseModel):
    habit_id: str
    date: str
    completed: bool = True

class ProposalFeedback(BaseModel):
    action_type: str
    outcome: Literal["approved", "modified", "rejected"]
    time: str | None = None
    reason: str = ""

class CadenceSnapshot(BaseModel):
    today: str
    areas: list[AreaSnapshot] = Field(default_factory=list)
    habits: list[HabitSnapshot] = Field(default_factory=list)
    tasks: list[TaskSnapshot] = Field(default_factory=list)
    rest_day_enabled: bool = False
    rest_day_weekday: int | None = None
    recent_logs: list[LogSnapshot] = Field(default_factory=list)
    proposal_feedback: list[ProposalFeedback] = Field(default_factory=list)