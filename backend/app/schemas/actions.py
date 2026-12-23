import re
from datetime import date
from typing import Annotated, Literal, Union
from uuid import uuid4
from pydantic import AfterValidator, BaseModel, Field, field_validator

from app.schemas.cadence import AreaColor, HabitSchedule, HabitTarget


def validate_iso_date(value: str) -> str:
    date.fromisoformat(value)
    return value


IsoDate = Annotated[str, AfterValidator(validate_iso_date)]


def validate_hhmm(value: str | None) -> str | None:
    if value is None:
        return None
    if not re.fullmatch(r"([01]\d|2[0-3]):[0-5]\d", value):
        raise ValueError("time must be HH:MM (00:00–23:59)")
    return value


class CreateAreaAction(BaseModel):
    action_type: Literal["create_area"]
    name: str = Field(min_length=1)
    color: AreaColor = "blue"


class ArchiveAreaAction(BaseModel):
    action_type: Literal["archive_area"]
    area_id: str
    archived_at: IsoDate


class CreateHabitAction(BaseModel):
    action_type: Literal["create_habit"]
    area_id: str
    name: str = Field(min_length=1)
    tracking: Literal["check", "number"]
    unit: str = ""
    target: HabitTarget | None = None
    schedule: HabitSchedule
    starts_on: IsoDate
    note: str = ""


class UpdateHabitAction(BaseModel):
    action_type: Literal["update_habit"]
    habit_id: str
    effective_from: IsoDate
    name: str | None = None
    target: HabitTarget | None = None
    schedule: HabitSchedule | None = None
    note: str | None = None


class ArchiveHabitAction(BaseModel):
    action_type: Literal["archive_habit"]
    habit_id: str
    archived_at: IsoDate


class SkipHabitAction(BaseModel):
    action_type: Literal["skip_habit"]
    habit_id: str
    date: IsoDate
    reason: str = ""


class CreateTaskAction(BaseModel):
    action_type: Literal["create_task"]
    area_id: str
    habit_id: str | None = None
    date: IsoDate
    title: str = Field(min_length=1)
    time: str | None = None
    note: str = ""

    @field_validator("time")
    @classmethod
    def check_time(cls, value: str | None) -> str | None:
        return validate_hhmm(value)


class RescheduleTaskAction(BaseModel):
    action_type: Literal["reschedule_task"]
    task_id: str
    new_date: IsoDate
    new_time: str | None = None

    @field_validator("new_time")
    @classmethod
    def check_new_time(cls, value: str | None) -> str | None:
        return validate_hhmm(value)

ProposedAction = Annotated[
    Union[CreateAreaAction,ArchiveAreaAction,CreateHabitAction,UpdateHabitAction,ArchiveHabitAction,SkipHabitAction,CreateTaskAction,RescheduleTaskAction],
    Field(discriminator="action_type")
]

PendingActionStatus = Literal[
    "pending", "approved", "modified", "rejected", "validation_failed"
]


class PendingAction(BaseModel):
    id: str = Field(default_factory=lambda: str(uuid4()))
    status: PendingActionStatus = "pending"
    rationale: str
    validation_errors: list[str] = Field(default_factory=list)
    action: ProposedAction