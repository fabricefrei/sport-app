import datetime as dt
from typing import Annotated, Literal

from pydantic import BaseModel, Field, model_validator

Feel = Literal["easy", "just_right", "hard", "too_hard"]
LATEST_SECONDS = 60 * 86400  # what was done without a connection gets through within this time


class SetIn(BaseModel):
    exercise: str = Field(min_length=1, max_length=96)  # planned exercise slug
    set: int = Field(ge=1, le=50)
    weight: float = Field(ge=0, le=1000)
    reps: int = Field(ge=0, le=1000)


class SwapIn(BaseModel):
    exercise: str = Field(min_length=1, max_length=96)  # planned exercise slug
    name: str = Field(min_length=1, max_length=160)  # what was done instead
    missing: bool = False  # the gym simply lacks the equipment: do not plan it there again


class SessionGymIn(BaseModel):
    gym: str = Field(min_length=1, max_length=20)  # the id from /api/gyms


class FinishIn(BaseModel):
    durationSeconds: int | None = Field(default=None, ge=0, le=86400)
    feel: Feel | None = None
    # Finish tapped without a connection: how long ago that was when it gets through
    endedSecondsAgo: int = Field(default=0, ge=0, le=LATEST_SECONDS)


class FeelIn(BaseModel):
    feel: Feel | None = None  # null clears the answer


class MissingIn(BaseModel):
    item: str = Field(min_length=1, max_length=64)


class DayIn(BaseModel):
    day: Literal["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]
    on: bool
    # An upper limit for that day; 0 = no limit, the coach picks the length. Kept when omitted.
    minutes: int | None = Field(default=None, ge=0, le=600)


class StatementIn(BaseModel):
    statement: str = Field(min_length=1, max_length=2000)  # the goal in the user's own words


class FocusNoteIn(BaseModel):
    kind: Literal["focus", "complaint"]
    text: str = Field(min_length=1, max_length=200)


class GymIn(BaseModel):
    name: str = Field(min_length=1, max_length=128)
    note: str = Field(default="", max_length=300)


class GymEditIn(BaseModel):
    """What is left out stays as it is. `missing` is the whole list of what the gym does not have."""
    name: str | None = Field(default=None, min_length=1, max_length=128)
    note: str | None = Field(default=None, max_length=300)
    missing: list[Annotated[str, Field(min_length=1, max_length=64)]] | None = Field(default=None, max_length=100)


class PlanIn(BaseModel):
    week: Literal["this", "next"] = "this"
    note: str = Field(default="", max_length=500)  # anything the coach should know for this plan


class PhoneIntervalIn(BaseModel):
    """A hard part as the clock on the phone ran it."""
    at: dt.datetime
    seconds: int = Field(ge=1, le=7200)


class WorkoutDoneIn(BaseModel):
    minutes: int | None = Field(default=None, ge=1, le=1440)
    distanceKm: float | None = Field(default=None, ge=0, le=1000)
    avgHr: int | None = Field(default=None, ge=30, le=250)
    feel: Feel | None = None
    doneSecondsAgo: int = Field(default=0, ge=0, le=LATEST_SECONDS)  # ticked off without a connection, as on the finish
    intervals: list[PhoneIntervalIn] = Field(default_factory=list, max_length=60)


class HeartRateIn(BaseModel):
    """The max heart rate, or the age it is estimated from (used once, never stored); neither takes it out."""
    max: int | None = Field(default=None, ge=120, le=230)
    age: int | None = Field(default=None, ge=10, le=100)


class AvailabilityIn(BaseModel):
    days: list[DayIn] = Field(min_length=1, max_length=7)


class OwnActivityIn(BaseModel):
    title: str = Field(min_length=1, max_length=128)
    repeat: Literal["weekly", "once"] = "weekly"
    day: Literal["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun",
                 "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"]
    time: str | None = Field(default=None, pattern=r"^([01]\d|2[0-3]):[0-5]\d$")
    minutes: int = Field(ge=5, le=1440)
    intensity: Literal["easy", "moderate", "hard"]
    loads: list[str] = Field(default_factory=list, max_length=12)


class BodyWeightIn(BaseModel):
    kg: float = Field(gt=0, le=1000)  # the service checks the sensible range and answers in words
    date: dt.date | None = None  # today when left out


class PlannedSetIn(BaseModel):
    reps: int = Field(ge=1, le=100)
    weight: float | None = Field(default=None, ge=0, le=500)  # null: no weight (bodyweight, or find it on the day)


class PlannedExerciseIn(BaseModel):
    """One exercise of a planned session as the user changed it (before or during the session). A known id keeps
    what the coach wrote about it; a new id must be in the library."""
    id: str = Field(min_length=1, max_length=96)
    sets: int = Field(ge=1, le=10)
    reps: int | None = Field(default=None, ge=1, le=100)
    seconds: int | None = Field(default=None, ge=5, le=600)  # a hold (plank, stretch)
    weight: float | None = Field(default=None, ge=0, le=500)  # null: no weight (bodyweight, or find it on the day)
    per_set: list[PlannedSetIn] | None = Field(default=None, min_length=1, max_length=10)  # each set on its own
    superset: int | None = Field(default=None, ge=1, le=20)  # neighbours with the same number are done in turns
    # only for an exercise put back right after it was removed (Undo): the note it had, instead of "Added by you."
    why: str | None = Field(default=None, max_length=600)


class SessionEditIn(BaseModel):
    exercises: list[PlannedExerciseIn] = Field(min_length=1, max_length=20)
    minutes: int | None = Field(default=None, ge=5, le=480)  # how long it takes now ("Less time"); left out: as it was


class WorkoutStepIn(BaseModel):
    kind: Literal["warmup", "work", "recover", "cooldown"]
    label: str = Field(default="", max_length=80)
    minutes: int = Field(ge=1, le=300)
    zone: int = Field(ge=1, le=5)
    target: str = Field(default="", max_length=200)


class WorkoutEditIn(BaseModel):
    steps: list[WorkoutStepIn] = Field(min_length=1, max_length=60)


class KeptSessionIn(BaseModel):
    """A session as the phone knows it: it was trained without a connection while the plan changed here."""
    date: dt.date
    kind: Literal["strength", "mobility", "endurance", "other"]
    title: str = Field(min_length=1, max_length=160)
    minutes: int = Field(ge=0, le=1440)
    sport: str = Field(default="", max_length=32)
    exercises: list[PlannedExerciseIn] = Field(default_factory=list, max_length=20)
    steps: list[WorkoutStepIn] = Field(default_factory=list, max_length=60)


class OwnProgramExercise(BaseModel):
    id: str = Field(min_length=1, max_length=96)
    sets: int = Field(ge=1, le=10)
    reps: int | None = Field(default=None, ge=1, le=100)
    seconds: int | None = Field(default=None, ge=1, le=600)  # under 5 s is raised to 5 (a hold the coach planned short)
    superset: int | None = Field(default=None, ge=1, le=20)


class OwnProgramStep(BaseModel):
    kind: Literal["warmup", "work", "recover", "cooldown"] = "work"
    zone: int = Field(ge=1, le=5)
    minutes: int = Field(ge=1, le=600)


class OwnProgramWorkout(BaseModel):
    day: Literal["mon", "tue", "wed", "thu", "fri", "sat", "sun"]
    kind: Literal["strength", "mobility", "endurance"]
    title: str = Field(default="", max_length=80)
    minutes: int = Field(ge=5, le=480)
    sport: Literal["run", "ride", "swim", "row", "walk", "hike", "ski", "other", ""] = ""
    exercises: list[OwnProgramExercise] = Field(default_factory=list, max_length=14)
    steps: list[OwnProgramStep] = Field(default_factory=list, max_length=30)


class OwnProgramIn(BaseModel):
    """A program the user writes in the editor (PUT /api/program)."""
    name: str = Field(default="", max_length=60)
    weeks: int = Field(ge=3, le=16)
    # None (left out) keeps the goals of the program that is changed
    goals: list[Annotated[str, Field(max_length=120)]] | None = Field(default=None, max_length=4)
    workouts: list[OwnProgramWorkout] = Field(max_length=14)
    keep_start: bool = Field(default=True, description="Changing the active program keeps its start and week count")


class SamplePlanStartIn(BaseModel):
    """Starting a sample plan as the own program (POST /api/sample-plans/{id}/start)."""
    variant: str = Field(default="", max_length=20)
    days: list[Annotated[int, Field(ge=0, le=6)]] = Field(min_length=1, max_length=7, description="Weekdays, 0 = Monday")
    weeks: int = Field(ge=3, le=16)
    sport: Literal["run", "ride", "swim", "row", "walk", "hike", ""] = ""
    keep: bool = Field(default=False, description="Workouts of another kind in the program there is stay")


class DeletePlannedIn(BaseModel):
    """What to take out of the plan, or to put back (POST /api/plan/delete and /api/plan/restore)."""
    id: str = Field(min_length=1, max_length=96)  # as in /plan/week: a session, or "own-<n>" with its date
    date: dt.date | None = None
    rework: bool = False


class MoveIn(BaseModel):
    """A planned workout on another day of its week (POST /api/plan/move)."""
    id: str = Field(min_length=1, max_length=96)
    to: dt.date
    every: bool = False  # every week of the program from now on


class EveryWeekIn(BaseModel):
    exercise: str | None = Field(default=None, max_length=128)  # only the swap of this planned exercise


class DayWorkoutIn(BaseModel):
    kind: Literal["strength", "mobility", "endurance"]
    title: str = Field(min_length=1, max_length=160)
    to: Literal["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"] | None = None  # null: left out


class TrainingDayIn(BaseModel):
    """A weekday switched on or off, and where the program's workouts of that day go (POST /api/plan/training-day)."""
    day: Literal["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]
    on: bool
    workouts: list[DayWorkoutIn] = Field(default_factory=list, max_length=3)


class DaysOffIn(BaseModel):
    """Holiday, trip, ill (POST /api/plan/days-off), both days included. `dry`: only say what would change."""
    first: dt.date
    last: dt.date
    allow: Literal["nothing", "stretch"] = "nothing"
    dry: bool = False


class AmountIn(BaseModel):
    kind: Literal["strength", "mobility", "endurance"]
    title: str = Field(min_length=1, max_length=160)
    n: int = Field(ge=0, le=7)


class AmountsIn(BaseModel):
    """The rough plan of one week (PUT /api/plan/amounts): its Monday, and the workouts whose number changes."""
    week: dt.date
    amounts: list[AmountIn] = Field(min_length=1, max_length=40)


class UndoIn(BaseModel):
    id: str = Field(min_length=1, max_length=40)


class TrainNowIn(BaseModel):
    """A workout today on top of the plan (POST /api/plan/train-now): like a planned one, or from these exercises."""
    copy_of: str | None = Field(default=None, max_length=96)
    title: str = Field(default="", max_length=80)
    exercises: list[PlannedExerciseIn] = Field(default_factory=list, max_length=20)

    @model_validator(mode="after")
    def _something(self) -> "TrainNowIn":
        if not self.copy_of and not self.exercises:
            raise ValueError("give copy_of or exercises")
        return self


class DoneEditIn(BaseModel):
    """Correcting something that was done (PUT /api/activities/{id}): what is left out stays; null takes a value away."""
    title: str | None = Field(default=None, min_length=1, max_length=128)
    sport: str | None = Field(default=None, max_length=32)  # a key of the sports list or one of the user's own
    date: dt.date | None = None
    minutes: int | None = Field(default=None, ge=1, le=1440)
    distanceKm: float | None = Field(default=None, ge=0, le=1000)
    avgHr: int | None = Field(default=None, ge=30, le=250)
    intensity: Literal["easy", "moderate", "hard"] | None = None


class LogActivityIn(BaseModel):
    """Something trained without a watch, today or on a past day (POST /api/activities/log)."""
    title: str = Field(min_length=1, max_length=128)
    date: dt.date
    time: str | None = Field(default=None, pattern=r"^([01]\d|2[0-3]):[0-5]\d$")
    minutes: int = Field(ge=5, le=1440)
    sport: str | None = Field(default=None, max_length=32)  # a key of data/seed/sports.json; left out: read from the title
    distanceKm: float | None = Field(default=None, ge=0, le=1000)
    intensity: Literal["easy", "moderate", "hard"] = "moderate"
