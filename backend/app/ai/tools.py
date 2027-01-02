"""The ONE place AI tools are defined. The in-app planner and the MCP server both use this
registry; never add a tool anywhere else. Each tool is a Pydantic model (validation) from
which the plain JSON schema sent to the model is generated."""

from __future__ import annotations

import datetime as dt
from dataclasses import dataclass
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field, ValidationError, model_validator

from app.services import supersets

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
    minutes: int | None = Field(default=None, ge=0, le=600,
                                description="Only if the user names a limit for that day; 0 removes a limit. Omit otherwise: "
                                            "the coach picks the length")


class FocusNoteIn(_Args):
    kind: Literal["focus", "complaint"]
    text: str = Field(min_length=1, max_length=200)


Equipment = Literal[
    "Barbell", "Dumbbells", "Kettlebell", "Bench", "Pull-up bar", "Dip bars", "Resistance band", "Exercise ball",
    "Foam roller", "Ab wheel", "Squat rack", "Weight plate", "Trap bar", "T-bar row", "Cable machine",
    "Smith machine", "Leg press machine", "Hack squat machine", "Leg extension machine", "Leg curl machine",
    "Calf raise machine", "Chest press machine", "Biceps curl machine", "Preacher curl machine", "Triceps machine",
    "Dip machine", "Hyperextension bench", "Hip abductor machine",
    "Hip adductor machine", "Shoulder press machine", "Ab crunch machine", "Back extension machine",
    "Chest fly machine", "Row machine", "Pull-up assist station"]
EQUIPMENT: tuple[str, ...] = Equipment.__args__  # every item the library's exercises need


class GymIn(_Args):
    name: str = Field(min_length=1, max_length=60, description="e.g. 'City Gym' or 'Home'")
    only_equipment: list[Equipment] | None = Field(
        default=None, max_length=40, description="A home or small setup: the only items there (everything else is "
                                                     "missing); a squat rack only when they have one")
    missing_equipment: list[Equipment] | None = Field(
        default=None, max_length=40, description="A gym that lacks a few items")


AboutText = Field(default=None, max_length=300)


class About(_Args):
    """Short notes from getting started, by topic of the question template (get_intake)."""

    experience: str | None = AboutText
    sports: str | None = AboutText
    place: str | None = AboutText
    preferences: str | None = AboutText
    health: str | None = AboutText
    upcoming: str | None = AboutText
    data: str | None = AboutText
    start: str | None = AboutText


class OwnActivityIn(_Args):
    title: str = Field(min_length=1, max_length=80)
    schedule: Literal["once", "weekly"]
    date: dt.date | None = Field(default=None, description="Required when schedule is 'once'")
    weekday: Weekday | None = Field(default=None, description="Required when schedule is 'weekly'")
    minutes: int = Field(ge=5, le=600)
    intensity: Intensity
    loads: list[str] = Field(default_factory=list, max_length=8, description="Loaded areas, e.g. legs, shoulders")

    @model_validator(mode="after")
    def _schedule_fields(self) -> "OwnActivityIn":
        if self.schedule == "once" and not self.date:
            raise ValueError("schedule 'once' needs 'date'")
        if self.schedule == "weekly" and not self.weekday:
            raise ValueError("schedule 'weekly' needs 'weekday'")
        return self


class GetIntakeArgs(_Args):
    pass


class UpdateProfileArgs(_Args):
    goal: str | None = Field(default=None, max_length=2000, description="Goal in the user's own words")
    priorities: list[str] | None = Field(default=None, max_length=8)
    constraints: list[str] | None = Field(default=None, max_length=8, description="Only if the user states one")
    availability: list[DayAvailability] | None = Field(default=None, max_length=7)
    focus_notes: list[FocusNoteIn] | None = Field(default=None, max_length=8)
    about: About | None = Field(default=None, description="Answers to the getting-started questions; only topics that changed")
    gym: GymIn | None = Field(default=None, description="Where the user trains; added if no gym has this name")
    own_activities: list[OwnActivityIn] | None = Field(default=None, max_length=6,
                                                       description="Fixed classes, team training or tours to add")
    ftp_w: int | None = Field(default=None, ge=50, le=600, description="Cycling FTP in watts, only if the user knows it")
    confirm: bool = Field(
        default=False,
        description="false: return what you understood and save nothing. "
        "true: only after the user confirmed the shown summary, save it.",
    )


# ---- plan ----------------------------------------------------------------------------------
class GetWeekPlanArgs(_Args):
    week_start: dt.date | None = Field(default=None, description="Monday of the week; default this week")


MuscleGroup = Literal["Core", "Neck", "Quads", "Hamstrings", "Glutes", "Upper back", "Chest", "Shoulders", "Arms"]


class SetTarget(_Args):
    reps: int = Field(ge=1, le=100)
    weight_kg: float | None = Field(default=None, ge=0, le=MAX_WEIGHT_KG,
                                    description="null: the exercise's weight (or found on the day)")


PER_SET = ("Only when the sets differ (pyramid, top set and back-off sets): one entry per set, in order. "
           "Leave it out when every set is the same.")


def _per_set_fits(self: Any) -> Any:
    """`per_set` decides the number of sets; `reps` and `weight_kg` follow its heaviest set (first one on a tie)."""
    if self.per_set:
        if self.hold_seconds:
            raise ValueError("'per_set' is for reps and weights, not for holds")
        self.sets = len(self.per_set)
        top = max(self.per_set, key=lambda s: s.weight_kg or 0)
        self.reps = top.reps
        if hasattr(self, "weight_kg") and top.weight_kg is not None:
            self.weight_kg = top.weight_kg
    return self


SUPERSET = ("Strength only: 2 or 3 exercises next to each other with the same number (1, 2, ...) are a superset, done in "
            "turns with a rest only after each round. Same number of sets in each. Leave it out for the rest.")


class PlannedExercise(_Args):
    exercise: str = Field(min_length=1, max_length=96, description="Exercise id from the library, exactly as listed")
    sets: int = Field(ge=1, le=10)
    reps: int | None = Field(default=None, ge=1, le=100, description="Reps per set (strength)")
    hold_seconds: int | None = Field(default=None, ge=5, le=600, description="Hold per set in seconds (stretches, planks)")
    weight_kg: float | None = Field(
        default=None, ge=0, le=MAX_WEIGHT_KG,
        description="Only for an exercise with logged history; null for bodyweight and for a first time")
    per_set: list[SetTarget] | None = Field(default=None, min_length=1, max_length=10, description=PER_SET)
    superset: int | None = Field(default=None, ge=1, le=7, description=SUPERSET)
    why: str = Field(min_length=1, max_length=300, description="One short sentence: what it does for this user")

    @model_validator(mode="after")
    def _reps_or_hold(self) -> "PlannedExercise":
        if self.reps is None and self.hold_seconds is None and not self.per_set:
            raise ValueError("give 'reps' or 'hold_seconds'")
        return _per_set_fits(self)


class EnduranceStep(_Args):
    kind: Literal["warmup", "work", "recover", "cooldown"] = "work"
    label: str | None = Field(default=None, max_length=60, description="e.g. 'Warm-up', 'Interval 1'")
    zone: int = Field(ge=1, le=5, description="Zone 1 (recovery) to 5 (VO2max)")
    minutes: int = Field(ge=1, le=600)
    target: str | None = Field(default=None, max_length=120, description="Plain words, e.g. 'easy, you can still talk'")


class PlannedSession(_Args):
    kind: Literal["strength", "mobility", "endurance"]
    sport: Literal["run", "ride", "swim", "row", "walk", "hike", "ski", "other"] | None = Field(
        default=None, description="Endurance only")
    title: str = Field(min_length=1, max_length=80)
    minutes: int = Field(ge=5, le=480)
    summary: str = Field(default="", max_length=300, description="One or two sentences: why this session, for this user")
    exercises: list[PlannedExercise] | None = Field(default=None, max_length=14, description="strength/mobility")
    steps: list[EnduranceStep] | None = Field(default=None, max_length=30, description="endurance")
    notes: list[str] | None = Field(default=None, max_length=4, description="Endurance only: short practical tips")

    @model_validator(mode="after")
    def _content_matches_kind(self) -> "PlannedSession":
        return _content_check(self)


def _content_check(self: Any) -> Any:
    """Strength and mobility take exercises, endurance takes steps and a sport."""
    if self.kind in ("strength", "mobility") and not self.exercises:
        raise ValueError(f"a {self.kind} session needs 'exercises'")
    if self.kind == "endurance" and not self.steps:
        raise ValueError("an endurance session needs 'steps'")
    if self.kind in ("strength", "mobility") and self.steps:
        raise ValueError(f"a {self.kind} session takes 'exercises', not 'steps'")
    if self.kind == "endurance" and self.exercises:
        raise ValueError("an endurance session takes 'steps', not 'exercises'")
    if self.kind == "endurance" and not self.sport:
        raise ValueError("an endurance session needs 'sport'")
    return _superset_check(self)


def _superset_check(self: Any) -> Any:
    marks = [x.superset for x in self.exercises or []]
    if any(marks) and getattr(self, "kind", "strength") != "strength":
        raise ValueError("'superset' is for strength sessions only")
    if wrong := supersets.problem(marks):
        raise ValueError(wrong)
    return self


class PlanDay(_Args):
    date: dt.date
    sessions: list[PlannedSession] = Field(max_length=3, description="Empty list = rest day")


class DayRule(_Args):
    date: dt.date
    allow: Literal["nothing", "stretch", "easy"] = Field(
        description="nothing: no session (trip, can't train); stretch: only a short stretch; "
        "easy: no zone 4-5 work and no leg strength (for example the days before a trip, to arrive fresh)")
    why: str = Field(min_length=1, max_length=80, description="The user's words this comes from, short")


class WeekDayRule(_Args):
    date: dt.date
    allow: Literal["nothing", "stretch", "easy", "train"] = Field(
        description="nothing: no session (trip, can't train); stretch: only a short stretch; easy: no zone 4-5 work and "
        "no leg strength; train: the user has time that day, also if it is not one of their usual training days")
    max_minutes: int | None = Field(default=None, ge=5, le=600, description="With train: the time they have that day, if "
                                    "they said it")
    why: str = Field(min_length=1, max_length=80, description="The user's words this comes from, short")


class LeftOut(_Args):
    workout: str = Field(min_length=1, max_length=80, description="Its title in the week as planned, exactly")
    why: str = Field(min_length=1, max_length=160, description="For the user: why it can wait and what covers it")


class PlanLimits(_Args):
    rest_days_per_week: int | None = Field(
        default=None, ge=0, le=7, description="Days a week without training (a short stretch is fine) the user asked for; "
        "null if they did not say")
    ramp_up: bool = Field(default=False, description="true if the user is returning or asked to start gently: "
                          "this week has at most one hard session and no session over 90 min")
    day_rules: list[WeekDayRule] = Field(default_factory=list, max_length=21,
                                         description="Dated wishes from the user: trips, days off, 'only a stretch today', "
                                         "'only 30 min on Thursday', 'I could go on Sunday instead'")


class ProposeWeekPlanArgs(_Args):
    week_start: dt.date = Field(description="Monday of the week")
    split: str = Field(min_length=1, max_length=60, description="The week in a few words, e.g. '2 full-body gym days + 3 endurance'")
    split_reason: str = Field(min_length=1, max_length=400, description="Why the week looks like this, for the user")
    days: list[PlanDay] = Field(min_length=1, max_length=7,
                                description="Every day you plan. Planned sessions on a listed day are replaced; other days stay.")
    limits: PlanLimits | None = Field(
        default=None, description="What the user's words ask of this week: rest days, a gentle start, dated days off. "
        "The app checks the plan against it.")
    left_out: list[LeftOut] = Field(
        default_factory=list, max_length=10, description="Planned workouts whose work is in no session of this week any "
        "more; the user sees them on the card. Empty if everything found a place.")
    confirm: bool = Field(
        default=False,
        description="false: check the plan and show it to the user, save nothing. true: save it "
        "(in a conversation only after the user agreed).",
    )

    @model_validator(mode="after")
    def _days_in_week(self) -> "ProposeWeekPlanArgs":
        if self.week_start.weekday() != 0:
            raise ValueError(f"week_start {self.week_start} is not a Monday")
        seen = set()
        for d in self.days:
            if not 0 <= (d.date - self.week_start).days <= 6:
                raise ValueError(f"day {d.date} is outside the week starting {self.week_start}")
            if d.date in seen:
                raise ValueError(f"day {d.date} appears twice")
            seen.add(d.date)
        return self


class ApproachLine(_Args):
    kind: Literal["strength", "endurance", "mobility", "rest"]
    per_week: int = Field(ge=0, le=14, description="Sessions (or rest days) a week")
    minutes: str = Field(default="", max_length=30, description="Typical length, e.g. '45-60 min'; empty for rest")
    detail: str = Field(min_length=1, max_length=160, description="What it contains, e.g. 'full body + core and neck'")
    why: str = Field(min_length=1, max_length=200, description="One plain sentence: why, for this user")


class ProposeApproachArgs(_Args):
    summary: str = Field(min_length=1, max_length=300, description="One or two sentences that open the card")
    understood: list[str] = Field(min_length=1, max_length=6,
                                  description="What you understood from the user's words: goals, priorities, limits")
    week: list[ApproachLine] = Field(min_length=1, max_length=6, description="The weekly structure you suggest")
    plans: list[str] = Field(default_factory=list, max_length=2, description="Ids of the sample plans this week builds on "
                             "(one for strength, one for endurance); empty if none fits")
    questions: list[str] = Field(default_factory=list, max_length=2,
                                 description="Only what is open and changes the week; usually none")
    focus_groups: list[MuscleGroup] = Field(default_factory=list, max_length=9,
                                            description="Muscle groups the goal emphasises")
    confirm: bool = Field(
        default=False,
        description="false: show it to the user as a card, save nothing. true: save the approach the user has seen "
        "and agreed to (only after they agreed).",
    )


# ---- program (several weeks) -------------------------------------------------------------------
class GetProgramArgs(_Args):
    pass


class GetSamplePlansArgs(_Args):
    ids: list[str] = Field(default_factory=list, max_length=3, description="Plans to read in full; empty lists all in short")


class GetProgressArgs(_Args):
    pass


class ProgramExercise(_Args):
    exercise: str = Field(min_length=1, max_length=96, description="Exercise id from the library, exactly as listed")
    sets: int = Field(ge=1, le=10)
    reps: int | None = Field(default=None, ge=1, le=100, description="Reps per set (strength)")
    hold_seconds: int | None = Field(default=None, ge=5, le=600, description="Hold per set in seconds (stretches, planks)")
    reps_per_set: list[int] | None = Field(
        default=None, min_length=1, max_length=10,
        description="Only when the reps differ per set (e.g. [5, 8, 8] for a top set and back-offs): one number per set")
    superset: int | None = Field(default=None, ge=1, le=7, description=SUPERSET)
    why: str = Field(min_length=1, max_length=200, description="One short sentence: what it does for this user")

    @model_validator(mode="after")
    def _reps_or_hold(self) -> "ProgramExercise":
        if self.reps_per_set:
            if self.hold_seconds:
                raise ValueError("'reps_per_set' is for reps, not for holds")
            if any(r < 1 or r > 100 for r in self.reps_per_set):
                raise ValueError("reps_per_set: each set has 1 to 100 reps")
            self.sets, self.reps = len(self.reps_per_set), self.reps_per_set[0]
        if self.reps is None and self.hold_seconds is None:
            raise ValueError("give 'reps' or 'hold_seconds'")
        return self


class ProgramWorkout(_Args):
    day: Weekday = Field(description="The weekday this workout is on, every week of the program")
    kind: Literal["strength", "mobility", "endurance"]
    sport: Literal["run", "ride", "swim", "row", "walk", "hike", "ski", "other"] | None = Field(
        default=None, description="Endurance only")
    title: str = Field(min_length=1, max_length=80)
    minutes: int = Field(ge=5, le=480)
    summary: str = Field(default="", max_length=300, description="One sentence: why this workout, for this user")
    exercises: list[ProgramExercise] | None = Field(default=None, max_length=14, description="strength/mobility; no weights: "
                                                    "the app takes them from the logged sets and the coach's next targets")
    steps: list[EnduranceStep] | None = Field(default=None, max_length=30, description="endurance")
    notes: list[str] | None = Field(default=None, max_length=4, description="Endurance only: short practical tips")

    @model_validator(mode="after")
    def _content_matches_kind(self) -> "ProgramWorkout":
        return _content_check(self)


class ProgramGoal(_Args):
    goal: str = Field(min_length=1, max_length=120, description="What this period should achieve, e.g. 'Raise VO2max'")
    measure: str = Field(default="", max_length=120, description="How it is checked at the review, e.g. 'VO2max from 44 to 46'")
    track: Literal["", "vo2max", "ftp", "body_weight", "exercise"] = Field(
        default="", description="Which number the Progress screen shows for it, if one fits; '' for none")
    exercise: str = Field(default="", max_length=80, description="With track 'exercise': the library id whose sets count")
    start: float | None = Field(default=None, ge=0, le=1000, description="With a track: the number now, in its unit; "
                                "null and the app takes the last value measured before the program")
    target: float | None = Field(default=None, ge=0, le=1000, description="With a track: the number this period aims "
                                 "for (VO2max ml/kg/min, FTP W, body weight kg, exercise: estimated one-rep max in kg "
                                 "from the logged sets); the same as start to keep a value; null if no number fits")


class ProgramStage(_Args):
    """From this week on other workouts of one kind: longer runs, more intervals, a lighter last week."""
    from_week: int = Field(ge=2, le=16, description="The first program week with these workouts, until the next stage of the kind")
    kind: Literal["strength", "mobility", "endurance"]
    workouts: list[ProgramWorkout] = Field(max_length=14, description="Every workout of this kind in such a week; the other "
                                           "kinds stay as they are")

    @model_validator(mode="after")
    def _one_kind(self) -> "ProgramStage":
        if any(w.kind != self.kind for w in self.workouts):
            raise ValueError(f"a {self.kind} stage takes only {self.kind} workouts")
        return self


class FromPlan(_Args):
    plan: str = Field(min_length=1, max_length=40, description="Sample plan id from get_sample_plans")
    variant: str = Field(default="", max_length=20, description="One of the plan's variants; empty for its first")
    days: list[Weekday] = Field(min_length=1, max_length=7, description="The weekdays for its workouts, as many as the variant "
                                "has; hard ones first in the week, the long one last")
    sport: Literal["run", "ride", "swim", "row", "walk", "hike", ""] = Field(default="", description="Endurance plans only")


class ProposeProgramArgs(_Args):
    name: str = Field(min_length=1, max_length=60, description="Short name, e.g. 'Base and VO2max, block 1'")
    weeks: int = Field(ge=3, le=16, description="How long the program runs before it is reviewed, usually 4-8 weeks")
    summary: str = Field(min_length=1, max_length=400, description="Why this program, for this user, in plain words")
    goals: list[ProgramGoal] = Field(min_length=1, max_length=4, description="Goals for this period")
    split: str = Field(min_length=1, max_length=60, description="The week in a few words, e.g. '2 full-body gym + 3 endurance'")
    split_reason: str = Field(min_length=1, max_length=400, description="Why the week looks like this")
    progression: str = Field(min_length=1, max_length=400,
                             description="How the program progresses over the weeks (weights, reps, intervals), plain words")
    workouts: list[ProgramWorkout] = Field(default_factory=list, max_length=14,
                                           description="Every workout of a normal week; the same week repeats for the whole "
                                           "program. With from_plans only the workouts that come on top")
    stages: list[ProgramStage] = Field(default_factory=list, max_length=24, description="Only when later weeks differ, e.g. "
                                       "longer runs from week 3 or a lighter last week; empty: every week is the same")
    from_plans: list[FromPlan] | None = Field(
        default=None, max_length=2, description="Take the workouts (and stages) of one or two sample plans as they are; "
        "the app fills them in and swaps what the gym lacks. Use it when a plan fits, write workouts yourself when not")
    plans: list[str] = Field(default_factory=list, max_length=2, description="Sample plans whose frame your own workouts "
                             "follow (ids); empty if none")
    rest_days_per_week: int | None = Field(default=None, ge=0, le=7,
                                           description="Rest days a week the user asked for; null if they did not say")
    ramp_up: bool = Field(default=False, description="true if the user is returning or asked to start gently: the first "
                          "week gets one set less per exercise and only its first hard endurance session stays hard")
    exceptions: list[DayRule] = Field(default_factory=list, max_length=21,
                                      description="Dated wishes inside the program period from the goal or the user: trips, "
                                      "days off, 'only a stretch that day'")
    understood: list[str] | None = Field(default=None, max_length=6,
                                         description="What you understood of the goal, short phrases shown to the user")
    focus_groups: list[MuscleGroup] | None = Field(default=None, max_length=9,
                                                   description="Muscle groups the goal and notes emphasise")
    confirm: bool = Field(
        default=False,
        description="false: check the program and show it to the user as a card, save nothing. true: save the program "
        "the user has seen and agreed to (only after they agreed). Saving refills the rest of this week from it.",
    )

    @model_validator(mode="after")
    def _has_workouts(self) -> "ProposeProgramArgs":
        if not self.workouts and not self.from_plans:
            raise ValueError("give 'workouts' (every workout of a normal week) or 'from_plans'")
        starts = [(st.kind, st.from_week) for st in self.stages]
        if len(set(starts)) < len(starts):
            raise ValueError("stages: each kind has one stage per from_week")
        return self


class SetNextWeightsArgs(_Args):
    exercise: str = Field(min_length=1, max_length=80)
    weight_kg: float = Field(ge=0, le=MAX_WEIGHT_KG, description="The heaviest set's weight")
    reps: int = Field(ge=1, le=100, description="Reps of that set (of every set when per_set is left out)")
    per_set: list[SetTarget] | None = Field(default=None, min_length=1, max_length=10, description=PER_SET)
    why: str = Field(min_length=1, max_length=300)

    @model_validator(mode="after")
    def _top_set(self) -> "SetNextWeightsArgs":
        if self.per_set:
            for st in self.per_set:
                if st.weight_kg is None:
                    st.weight_kg = self.weight_kg
            top = max(self.per_set, key=lambda st: st.weight_kg or 0)
            self.weight_kg, self.reps = top.weight_kg or 0, top.reps
        return self


class SetNextWorkoutArgs(_Args):
    title: str | None = Field(default=None, max_length=80, description="New title when the content changed, e.g. '5 x 4 min'")
    steps: list[EnduranceStep] = Field(min_length=1, max_length=30,
                                       description="The complete steps of the next session of this sport")
    why: str = Field(min_length=1, max_length=300, description="One or two sentences for the user: why this change")


class AdjustTodayArgs(_Args):
    option: Literal["weak", "strong", "short", "sore", "poor-sleep"] = Field(
        description="The user's check-in answer"
    )
    note: str | None = Field(default=None, max_length=200, description="Extra detail the user gave, if any")
    title: str = Field(min_length=1, max_length=80, description="Short name of the adjusted session")
    why: str = Field(min_length=1, max_length=300, description="One or two sentences: why this change")
    changes: list[str] = Field(min_length=1, max_length=6, description="What changed, one short line each")
    minutes: int | None = Field(default=None, ge=5, le=480, description="New session length, if it changed")
    exercises: list[PlannedExercise] | None = Field(
        default=None, max_length=14,
        description="Gym or stretching session: the complete adjusted exercise list (library ids), replacing the planned one",
    )
    steps: list[EnduranceStep] | None = Field(
        default=None, max_length=30, description="Endurance session: the complete adjusted list of steps")

    @model_validator(mode="after")
    def _one_content(self) -> "AdjustTodayArgs":
        if bool(self.exercises) == bool(self.steps):
            raise ValueError("give either 'exercises' (gym, stretching) or 'steps' (endurance)")
        return _superset_check(self)


class SearchExercisesArgs(_Args):
    query: str = Field(default="", max_length=60, description="Words in the exercise name")
    muscle: str = Field(default="", max_length=20, description="Main muscle, e.g. quadriceps, abdominals, neck")
    kind: Literal["", "strength", "mobility"] = ""


class GetRecentTrainingArgs(_Args):
    days: int = Field(default=14, ge=1, le=90)


class AddOwnActivityArgs(OwnActivityIn):
    confirm: bool = Field(
        default=False,
        description="false: return what you understood, save nothing. true: only after the user confirmed.",
    )


Muscle = Literal["abdominals", "abductors", "adductors", "biceps", "calves", "chest", "forearms", "glutes", "hamstrings",
                 "hip flexors", "lats", "lower back", "middle back", "neck", "obliques", "quadriceps", "rotator cuff",
                 "serratus", "shins", "shoulders", "traps", "triceps"]


class ExerciseMuscles(_Args):
    exercise: str = Field(min_length=1, max_length=96, description="The exercise id as given")
    primary: list[Muscle] = Field(min_length=1, max_length=3,
                                  description="Main muscles, the one that does most of the work first")
    secondary: list[Muscle] = Field(default_factory=list, max_length=5, description="Muscles that clearly help")


class CheckExerciseMusclesArgs(_Args):
    exercises: list[ExerciseMuscles] = Field(min_length=1, max_length=40, description="Every exercise of the request")


class ExerciseImportance(_Args):
    exercise: str = Field(min_length=1, max_length=96, description="The exercise id as given")
    importance: Literal["key", "normal", "extra"] = Field(description="key stays to the end, extra is the first to go")


class RateExercisesArgs(_Args):
    exercises: list[ExerciseImportance] = Field(min_length=1, max_length=80, description="Every exercise under 'rate'")


class ExplainExerciseArgs(_Args):
    exercise: str = Field(min_length=1, max_length=80)
    what: str = Field(min_length=1, max_length=300, description="What it trains, one or two sentences")
    how: list[str] = Field(min_length=1, max_length=8, description="Steps")
    mistakes: list[str] = Field(min_length=1, max_length=6)
    easier: str = Field(min_length=1, max_length=200)
    harder: str = Field(min_length=1, max_length=200)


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
    Tool("get_intake", "The getting-started question template: everything a first program needs, each question with "
         "why it matters and where the answer is saved, and what is already known. Use it when the user starts or "
         "has no agreed approach yet, and ask only what is missing.", GetIntakeArgs),
    Tool(
        "update_profile",
        "Propose profile changes from what the user said. With confirm=false nothing is saved: the app returns "
        "what it understood so the user can check it. Call again with confirm=true only after the user agreed.",
        UpdateProfileArgs,
    ),
    Tool("get_week_plan", "Read the training plan of one week.", GetWeekPlanArgs),
    Tool(
        "propose_week_plan",
        "Change single days of one week, for adjustments only (a trip, a short week, a moved session): the "
        "program stays as it is and next week follows it again. With less time, put the work of the lost days into the "
        "days that remain instead of deleting it, and name what is left out. Strength and mobility sessions list library exercises "
        "with sets, reps or hold, weight and a short why; endurance sessions list steps with zone and minutes. "
        "Own activities are fixed: plan around them, never move them. With confirm=false the app checks the change "
        "and shows it, saving nothing; confirm=true saves it.",
        ProposeWeekPlanArgs,
    ),
    Tool("get_program", "Read the training program the user follows for several weeks: goals for the period, why, "
         "split, every workout with its exercises, the current target weights, which week it is and when it ends.",
         GetProgramArgs),
    Tool("get_sample_plans", "Read the app's sample plans: well-founded plans for common situations (strength one to four "
         "days, first steps, for runners and cyclists, at home; endurance once a week to a half marathon). Each is a frame "
         "with sensible ranges, the reasons, the evidence and an example week. Without ids: a short list to choose from.",
         GetSamplePlansArgs),
    Tool(
        "propose_program",
        "Write a new training program for several weeks (usually 4-8): goals for the period, why, the split and every "
        "workout of a normal week with library exercises (no weights) or endurance steps. Every week of the period is "
        "filled from it without asking you again; only weights move. Use it for a new or reviewed program or when the "
        "user wants the program itself changed, not for one week's adjustment. With confirm=false the app checks it "
        "and shows it as a card; confirm=true saves the one the user agreed to.",
        ProposeProgramArgs,
    ),
    Tool(
        "propose_approach",
        "Show the user what you understood of their goal and the weekly structure you suggest (how often strength, "
        "endurance, mobility and rest, with reasons), before any plan is made. Weekly plans follow the agreed "
        "approach. With confirm=false the app shows it as a card; confirm=true saves the one the user agreed to.",
        ProposeApproachArgs,
    ),
    Tool(
        "set_next_weights",
        "Set the target weight and reps for an exercise's next session, with a short why. The app caps extreme jumps.",
        SetNextWeightsArgs,
    ),
    Tool(
        "set_next_workout",
        "Change the next planned endurance session of the same sport after a recorded workout: its complete steps "
        "(and title), with a short why. Only when the recording shows a reason; keep the session's purpose.",
        SetNextWorkoutArgs,
    ),
    Tool(
        "adjust_today",
        "Adapt today's session to the user's check-in answer (weak, strong, short, sore or poor-sleep): "
        "give the complete adjusted exercise list (or steps for endurance) plus a title, the changes and why.",
        AdjustTodayArgs,
    ),
    Tool("get_recent_training", "Summaries of recent training (no raw data): sessions, sets per muscle with the targets the "
         "user sees in Progress, feel, the last logged sets of each exercise, and recorded workouts with their "
         "intervals planned against done.", GetRecentTrainingArgs),
    Tool("get_progress", "How the user progresses: each goal of the program with its start, target, latest value, "
         "% of the way and whether it is on track; every lift's estimated max per session (trend in kg a week, best, "
         "sessions since the best, stalled or rising); the strength index; sessions planned and done per week for "
         "12 weeks; endurance trends. Summary numbers only.", GetProgressArgs),
    Tool("search_exercises", "Look up exercise ids in the library by name words, main muscle or kind. "
         "Plans may only use ids from the library.", SearchExercisesArgs),
    Tool(
        "add_own_activity",
        "Add a fixed activity of the user (class, team sport, hike; once or weekly). With confirm=false nothing "
        "is saved and the app returns what it understood; call again with confirm=true only after the user agreed.",
        AddOwnActivityArgs,
    ),
    Tool(
        "check_exercise_muscles",
        "Give the checked muscle lists of the exercises in the request: main muscles and helpers, from the fixed list "
        "of muscle names. Keep a list that is right; correct one that misses or misnames a muscle.",
        CheckExerciseMusclesArgs,
    ),
    Tool(
        "rate_exercises",
        "Say how much each exercise of the request matters for this user's goals. When there is less time than planned, "
        "the app shortens a session by it.",
        RateExercisesArgs,
    ),
    Tool(
        "explain_exercise",
        "Write the explanation of an exercise: what it does, how to do it, common mistakes, an easier and a harder variant.",
        ExplainExerciseArgs,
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
