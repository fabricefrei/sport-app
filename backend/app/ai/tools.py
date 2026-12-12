"""The ONE place AI tools are defined. The in-app planner and the MCP server both use this
registry; never add a tool anywhere else. Each tool is a Pydantic model (validation) from
which the plain JSON schema sent to the model is generated."""

from __future__ import annotations

import datetime as dt
from dataclasses import dataclass
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field, ValidationError, model_validator

from .providers.base import ToolDef


class _Args(BaseModel):
    model_config = ConfigDict(extra="forbid")


Weekday = Literal["mon", "tue", "wed", "thu", "fri", "sat", "sun"]
Intensity = Literal["easy", "moderate", "hard"]
MAX_WEIGHT_KG = 500  # absolute sanity bound; the app enforces tighter progression caps itself


# ---- profile -------------------------------------------------------------------------------
class GetProfileArgs(_Args):
    pass


class DayAvailability(_Args):
    day: Weekday
    on: bool = Field(description="Can the user train this day?")
    minutes: int | None = Field(default=None, ge=0, le=600, description="Time available that day")


class FocusNoteIn(_Args):
    kind: Literal["focus", "complaint"]
    text: str = Field(min_length=1, max_length=200)


class UpdateProfileArgs(_Args):
    goal: str | None = Field(default=None, max_length=500, description="Goal in the user's own words")
    priorities: list[str] | None = Field(default=None, max_length=8)
    constraints: list[str] | None = Field(default=None, max_length=8, description="Only if the user states one")
    availability: list[DayAvailability] | None = Field(default=None, max_length=7)
    focus_notes: list[FocusNoteIn] | None = Field(default=None, max_length=8)
    confirm: bool = Field(
        default=False,
        description="false: return what you understood and save nothing. "
        "true: only after the user confirmed the shown summary, save it.",
    )


# ---- plan ----------------------------------------------------------------------------------
class GetWeekPlanArgs(_Args):
    week_start: dt.date | None = Field(default=None, description="Monday of the week; default this week")


class PlannedExercise(_Args):
    exercise: str = Field(min_length=1, max_length=80, description="Exercise slug from the library")
    sets: int = Field(ge=1, le=10)
    reps: int = Field(ge=1, le=100)
    weight_kg: float | None = Field(default=None, ge=0, le=MAX_WEIGHT_KG, description="null for bodyweight")
    why: str = Field(min_length=1, max_length=300, description="One short sentence")


class EnduranceStep(_Args):
    zone: int = Field(ge=1, le=7, description="Training zone 1-7")
    minutes: int = Field(ge=1, le=600)
    note: str | None = Field(default=None, max_length=120)


class PlannedSession(_Args):
    kind: Literal["strength", "mobility", "endurance", "other"]
    title: str = Field(min_length=1, max_length=80)
    minutes: int = Field(ge=5, le=300)
    exercises: list[PlannedExercise] | None = Field(default=None, max_length=14, description="strength/mobility")
    steps: list[EnduranceStep] | None = Field(default=None, max_length=20, description="endurance")

    @model_validator(mode="after")
    def _content_matches_kind(self) -> "PlannedSession":
        if self.kind in ("strength", "mobility") and not self.exercises:
            raise ValueError(f"a {self.kind} session needs 'exercises'")
        if self.kind == "endurance" and not self.steps:
            raise ValueError("an endurance session needs 'steps'")
        if self.kind in ("strength", "mobility") and self.steps:
            raise ValueError(f"a {self.kind} session takes 'exercises', not 'steps'")
        if self.kind == "endurance" and self.exercises:
            raise ValueError("an endurance session takes 'steps', not 'exercises'")
        return self


class PlanDay(_Args):
    date: dt.date
    sessions: list[PlannedSession] = Field(max_length=3)


class ProposeWeekPlanArgs(_Args):
    week_start: dt.date
    split: str = Field(min_length=1, max_length=60, description="e.g. 'Upper/Lower'")
    split_reason: str = Field(min_length=1, max_length=300)
    days: list[PlanDay] = Field(min_length=1, max_length=7)

    @model_validator(mode="after")
    def _days_in_week(self) -> "ProposeWeekPlanArgs":
        seen = set()
        for d in self.days:
            if not 0 <= (d.date - self.week_start).days <= 6:
                raise ValueError(f"day {d.date} is outside the week starting {self.week_start}")
            if d.date in seen:
                raise ValueError(f"day {d.date} appears twice")
            seen.add(d.date)
        return self


class SetNextWeightsArgs(_Args):
    exercise: str = Field(min_length=1, max_length=80)
    weight_kg: float = Field(ge=0, le=MAX_WEIGHT_KG)
    reps: int = Field(ge=1, le=100)
    why: str = Field(min_length=1, max_length=300)


class AdjustTodayArgs(_Args):
    option: Literal["weak", "strong", "short", "sore", "poor-sleep"] = Field(
        description="The user's check-in answer"
    )
    note: str | None = Field(default=None, max_length=200, description="Extra detail the user gave, if any")
    title: str = Field(min_length=1, max_length=80, description="Short name of the adjusted session")
    why: str = Field(min_length=1, max_length=300, description="One or two sentences: why this change")
    changes: list[str] = Field(min_length=1, max_length=6, description="What changed, one short line each")
    minutes: int | None = Field(default=None, ge=5, le=300, description="New session length, if it changed")
    exercises: list[PlannedExercise] = Field(
        min_length=1, max_length=14,
        description="The complete adjusted exercise list for today (library slugs), replacing the planned one",
    )


class GetRecentTrainingArgs(_Args):
    days: int = Field(default=14, ge=1, le=90)


class AddOwnActivityArgs(_Args):
    title: str = Field(min_length=1, max_length=80)
    schedule: Literal["once", "weekly"]
    date: dt.date | None = Field(default=None, description="Required when schedule is 'once'")
    weekday: Weekday | None = Field(default=None, description="Required when schedule is 'weekly'")
    minutes: int = Field(ge=5, le=600)
    intensity: Intensity
    loads: list[str] = Field(default_factory=list, max_length=8, description="Loaded areas, e.g. legs, shoulders")
    confirm: bool = Field(
        default=False,
        description="false: return what you understood, save nothing. true: only after the user confirmed.",
    )

    @model_validator(mode="after")
    def _schedule_fields(self) -> "AddOwnActivityArgs":
        if self.schedule == "once" and not self.date:
            raise ValueError("schedule 'once' needs 'date'")
        if self.schedule == "weekly" and not self.weekday:
            raise ValueError("schedule 'weekly' needs 'weekday'")
        return self


class ExplainExerciseArgs(_Args):
    exercise: str = Field(min_length=1, max_length=80)
    what: str = Field(min_length=1, max_length=300, description="What it trains, one or two sentences")
    how: list[str] = Field(min_length=1, max_length=8, description="Steps")
    mistakes: list[str] = Field(min_length=1, max_length=6)
    easier: str = Field(min_length=1, max_length=200)
    harder: str = Field(min_length=1, max_length=200)


Joint = Field(default=None, ge=-180, le=180)


class Joints(_Args):
    """Angles in degrees; 180 is a fully straight limb, smaller is more bent. Omit unused joints."""

    neck: float | None = Joint
    spine: float | None = Joint
    l_shoulder: float | None = Joint
    r_shoulder: float | None = Joint
    l_elbow: float | None = Joint
    r_elbow: float | None = Joint
    l_hip: float | None = Joint
    r_hip: float | None = Joint
    l_knee: float | None = Joint
    r_knee: float | None = Joint
    l_ankle: float | None = Joint
    r_ankle: float | None = Joint


class Pose(_Args):
    stance: Literal["stand", "sit", "lie"]
    joints: Joints


class WriteExercisePoseArgs(_Args):
    exercise: str = Field(min_length=1, max_length=80)
    equipment: list[str] = Field(default_factory=list, max_length=4, description="Items drawn, e.g. barbell, bench")
    start: Pose
    end: Pose


# ---- registry ------------------------------------------------------------------------------
def _inline(schema: dict[str, Any]) -> dict[str, Any]:
    """Resolve $ref/$defs and drop titles so small models see a flat, compact schema."""
    defs = schema.get("$defs", {})

    def walk(n: Any) -> Any:
        if isinstance(n, dict):
            if "$ref" in n:
                return walk(defs[n["$ref"].rsplit("/", 1)[-1]])
            out = {k: walk(v) for k, v in n.items() if k not in ("$defs", "title")}
            if out.get("type") == "object" and "properties" in out:
                out.setdefault("additionalProperties", False)
            return out
        if isinstance(n, list):
            return [walk(v) for v in n]
        return n

    return walk(schema)


@dataclass(frozen=True)
class Tool:
    name: str
    description: str
    args_model: type[_Args]

    @property
    def input_schema(self) -> dict[str, Any]:
        return _inline(self.args_model.model_json_schema())

    def to_def(self) -> ToolDef:
        return ToolDef(self.name, self.description, self.input_schema)


_TOOLS = [
    Tool("get_profile", "Read the user's profile: goal, priorities, availability, focus notes, constraints.", GetProfileArgs),
    Tool(
        "update_profile",
        "Propose profile changes from what the user said. With confirm=false nothing is saved: the app returns "
        "what it understood so the user can check it. Call again with confirm=true only after the user agreed.",
        UpdateProfileArgs,
    ),
    Tool("get_week_plan", "Read the training plan of one week.", GetWeekPlanArgs),
    Tool(
        "propose_week_plan",
        "Write the plan for a week as days with sessions. Strength/mobility sessions list exercises with "
        "sets, reps, weight and a short why; endurance sessions list steps with zone and minutes. "
        "Own activities are fixed: plan around them, never move them.",
        ProposeWeekPlanArgs,
    ),
    Tool(
        "set_next_weights",
        "Set the target weight and reps for an exercise's next session, with a short why. The app caps extreme jumps.",
        SetNextWeightsArgs,
    ),
    Tool(
        "adjust_today",
        "Adapt today's session to the user's check-in answer (weak, strong, short, sore or poor-sleep): "
        "give the complete adjusted exercise list plus a title, the changes and why.",
        AdjustTodayArgs,
    ),
    Tool("get_recent_training", "Summaries of recent training (no raw data): sessions, sets per muscle, feel.", GetRecentTrainingArgs),
    Tool(
        "add_own_activity",
        "Add a fixed activity of the user (class, team sport, hike; once or weekly). With confirm=false nothing "
        "is saved and the app returns what it understood; call again with confirm=true only after the user agreed.",
        AddOwnActivityArgs,
    ),
    Tool(
        "explain_exercise",
        "Write the explanation of an exercise: what it does, how to do it, common mistakes, an easier and a harder variant.",
        ExplainExerciseArgs,
    ),
    Tool(
        "write_exercise_pose",
        "Write the start and end pose of an exercise for the line figure: stance (stand, sit, lie), joint angles "
        "in degrees (180 = straight limb) and equipment.",
        WriteExercisePoseArgs,
    ),
]

TOOLS: dict[str, Tool] = {t.name: t for t in _TOOLS}


def tool_defs(names: list[str] | None = None) -> list[ToolDef]:
    return [TOOLS[n].to_def() for n in (names or TOOLS)]


class ToolArgumentError(ValueError):
    """The model sent arguments that do not validate. The message is sent back to the model."""


def validate_args(name: str, arguments: dict[str, Any]) -> BaseModel:
    tool = TOOLS.get(name)
    if tool is None:
        raise ToolArgumentError(f"Unknown tool {name!r}. Available: {', '.join(TOOLS)}")
    try:
        return tool.args_model.model_validate(arguments)
    except ValidationError as e:
        lines = [f"- {'.'.join(str(p) for p in err['loc']) or '(root)'}: {err['msg']}" for err in e.errors()[:8]]
        raise ToolArgumentError(f"Invalid arguments for {name}:\n" + "\n".join(lines)) from e
