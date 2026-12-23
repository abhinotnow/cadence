from app.schemas.actions import (
    CreateAreaAction, 
    ArchiveAreaAction, 
    CreateHabitAction, 
    UpdateHabitAction, 
    ArchiveHabitAction, 
    SkipHabitAction, 
    CreateTaskAction, 
    RescheduleTaskAction)
from app.schemas.memory import MemoryCandidate
from typing import Any
from pydantic import BaseModel

def __build_tool(name: str, description: str, schema: dict[str, Any]) -> dict[str, Any]:
    return {
    "type": "function",
    "function": {
        "name": name,
        "description": description,
        "parameters": schema,
    },
}

def _action_tool(action_type: str, description: str, model: type[BaseModel]) -> dict[str, Any]:
    schema = model.model_json_schema()
    props = schema.setdefault("properties", {})
    props.pop("action_type", None)

    required = [f for f in schema.get("required", []) if f != "action_type"]
    props["rationale"] = {"type": "string", "description": "Short 1-sentence reason shown to the user."}
    required.append("rationale")
    schema["required"] = required

    tool = __build_tool(name=action_type, description=description, schema= schema)
    return tool

ACTION_TOOL_MODELS: dict[str, type[BaseModel]] = {
    "create_area": CreateAreaAction,
    "archive_area": ArchiveAreaAction,
    "create_habit": CreateHabitAction, 
    "update_habit": UpdateHabitAction, 
    "archive_habit": ArchiveHabitAction, 
    "skip_habit": SkipHabitAction, 
    "create_task": CreateTaskAction, 
    "reschedule_task": RescheduleTaskAction
}

_ACTION_DESCRIPTIONS: dict[str, str] = {
    "create_area": "Propose a new life area when the user asks to create one or confirms a plan needing it.",
    "archive_area": "Propose archiving an active area when the user explicitly asks to retire or remove it.",
    "create_habit": "Propose a new recurring habit after the user asks to add it or confirms a plan. For schedule.type='days', use integer weekdays 0=Sun, 1=Mon, 2=Tue, 3=Wed, 4=Thu, 5=Fri, 6=Sat (never strings like 'Mon').",
    "update_habit": "Propose updating an existing active habit's name, target, schedule, or note.",
    "archive_habit": "Propose archiving an active habit when the user asks to stop or retire it.",
    "skip_habit": "Propose skipping an active habit on a specific date (e.g. rest day, illness, travel).",
    "create_task": "Propose a one-off scheduled or unscheduled task using exact dates from Today/Upcoming.",
    "reschedule_task": "Propose moving an existing task to a new date or time using exact dates from Today/Upcoming.",
}

def _strip_titles(obj: Any) -> Any:
    if isinstance(obj, dict):
        return {
            k: _strip_titles(v)
            for k, v in obj.items()
            if not (k == "title" and isinstance(v, str))
        }
    if isinstance(obj, list):
        return [_strip_titles(x) for x in obj]
    return obj


def _build_batch_action_tool() -> dict[str, Any]:
    """Single batch tool so models that ignore parallel_tool_calls can propose multiple actions in one turn."""
    variants: list[dict[str, Any]] = []
    defs: dict[str, Any] = {}
    for name, model in ACTION_TOOL_MODELS.items():
        schema = model.model_json_schema()
        for def_name, def_schema in schema.pop("$defs", {}).items():
            defs[def_name] = def_schema
        props = schema.setdefault("properties", {})
        props["action_type"] = {"type": "string", "enum": [name]}
        props["rationale"] = {"type": "string", "description": "Short 1-sentence reason shown to the user."}
        required = list(schema.get("required", []))
        if "action_type" not in required:
            required.append("action_type")
        if "rationale" not in required:
            required.append("rationale")
        schema["required"] = required
        schema["description"] = _ACTION_DESCRIPTIONS[name]
        variants.append(schema)

    params: dict[str, Any] = {
        "type": "object",
        "properties": {
            "reply": {
                "type": "string",
                "description": "Concise calm message summarizing what you drafted for review (no emojis).",
            },
            "actions": {
                "type": "array",
                "description": "All requested actions in one batch. Create new areas before proposing habits/tasks that need their area_id.",
                "items": {"anyOf": variants},
            },
        },
        "required": ["actions"],
    }
    if defs:
        params["$defs"] = defs
    return __build_tool(
        name="propose_actions",
        description="Propose one or more Cadence actions (areas, habits, tasks, skips, archives, reschedules) in a single call. Always include EVERY item the user asked for or confirmed. For days schedules, use integer weekdays only: 0=Sun, 1=Mon, 2=Tue, 3=Wed, 4=Thu, 5=Fri, 6=Sat.",
        schema=_strip_titles(params),
    )


TEMPO_TOOLS: list[dict[str, Any]] = [
    _build_batch_action_tool(),
    __build_tool(
        name="save_memory",
        description="Save a durable user goal, habit, preference, constraint, or routine update. Reuse existing subject_keys when reinforcing or superseding.",
        schema=MemoryCandidate.model_json_schema(),
    ),
]