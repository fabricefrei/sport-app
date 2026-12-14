"""Pose data for the coach's exercise drawing (frontend/js/components/line-figure.js).

Two poses of one jointed figure, as joint angles in degrees, plus the equipment in the picture. The data is
written once per exercise (data/seed/exercise_rigs.json, later also by the coach) and checked here before it
is saved: unknown keys and angles a joint cannot reach are refused. The same poses draw the male and the
female figure."""
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field

Part = Literal["feet", "hands", "hips", "upper_back", "knees", "left_foot", "right_foot"]


def _deg(low: float, high: float):
    return Annotated[float, Field(ge=low, le=high)]


class _Strict(BaseModel):
    model_config = ConfigDict(extra="forbid")


class Rest(_Strict):
    """What carries the body: the floor under its lowest point, or one part at a height (a bench, a bar in
    the hands). `settle`: the part that must also touch the floor; the figure is tipped until it does."""
    on: Literal["floor"] | None = None
    part: Part | None = None
    height: Annotated[float, Field(ge=0, le=260)] = 0
    settle: Part | None = None


class Pelvis(_Strict):
    pitch: _deg(-180, 180) = 0  # forward +; lying on the back -90, face down 90
    turn: _deg(-180, 180) = 0
    lean: _deg(-90, 90) = 0


class Spine(_Strict):
    bend: _deg(-30, 90) = 0  # forward +
    side: _deg(-40, 40) = 0
    twist: _deg(-60, 60) = 0


class Neck(_Strict):
    bend: _deg(-60, 60) = 0
    side: _deg(-45, 45) = 0
    twist: _deg(-80, 80) = 0


class Hip(_Strict):
    flex: _deg(-30, 150) | None = None
    out: _deg(-30, 80) | None = None
    turn: _deg(-60, 60) | None = None


class Knee(_Strict):
    flex: _deg(0, 160) | None = None


class Ankle(_Strict):
    flex: _deg(-80, 40) | None = None
    flat: bool | None = None  # sole parallel to the floor


class Shoulder(_Strict):
    flex: _deg(-70, 190) | None = None
    out: _deg(-20, 180) | None = None
    turn: _deg(-100, 100) | None = None


class Elbow(_Strict):
    flex: _deg(0, 160) | None = None


class Pose(_Strict):
    """Both sides take the plural key (`hips`); `left_hip` / `right_hip` set one side on top of it."""
    rest: Rest | None = None
    pelvis: Pelvis | None = None
    spine: Spine | None = None
    neck: Neck | None = None
    hips: Hip | None = None
    left_hip: Hip | None = None
    right_hip: Hip | None = None
    knees: Knee | None = None
    left_knee: Knee | None = None
    right_knee: Knee | None = None
    ankles: Ankle | None = None
    left_ankle: Ankle | None = None
    right_ankle: Ankle | None = None
    shoulders: Shoulder | None = None
    left_shoulder: Shoulder | None = None
    right_shoulder: Shoulder | None = None
    elbows: Elbow | None = None
    left_elbow: Elbow | None = None
    right_elbow: Elbow | None = None


class Equipment(_Strict):
    type: Literal["mat", "bench", "barbell", "dumbbell", "pullup_bar"]
    on: Literal["hips", "shoulders"] | None = None  # barbell: where it lies; in the hands when left out
    plate: Annotated[float, Field(ge=8, le=30)] | None = None  # barbell: plate radius
    axis: Literal["side"] | None = None  # dumbbell: handle across the body instead of along the forearm
    across: bool | None = None  # bench: turned across the body
    under: Part | None = None  # bench: the part that lies on it in the end pose
    x: Annotated[float, Field(ge=-300, le=300)] | None = None  # bench: place along the body, when not `under`
    height: Annotated[float, Field(ge=10, le=120)] | None = None  # bench
    from_: Annotated[float, Field(ge=-300, le=300)] | None = Field(default=None, alias="from")  # mat: its ends
    to: Annotated[float, Field(ge=-300, le=300)] | None = None


class Rig(_Strict):
    view: Literal["front", "side", "back"] = "front"
    fixed: Part = "feet"
    equipment: list[Equipment] = Field(default_factory=list, max_length=4)
    start: Pose
    end: Pose


def check_rig(data: dict) -> dict:
    """The pose data as it is saved: validated, with only what was written. Raises ValueError with what is wrong.
    The mark a coach-written pose carries in the database (`by`; services/exercise_drawing.py) is not part of
    the pose and is dropped here."""
    data = {k: v for k, v in data.items() if k != "by"}
    rig = Rig.model_validate(data)
    if rig.start == rig.end:
        raise ValueError("start and end are the same pose: the two pictures must differ. For a held stretch or hold, "
                         "make start the relaxed position just before it and end the full position")
    for eq in rig.equipment:
        if eq.type == "bench" and (eq.height is None or (eq.under is None and eq.x is None)):
            raise ValueError("a bench needs a height and either `under` or `x`")
        if eq.type == "mat" and (eq.from_ is None or eq.to is None or eq.from_ >= eq.to):
            raise ValueError("a mat needs `from` and `to`, from the smaller to the larger")
    for name, pose in (("start", rig.start), ("end", rig.end)):
        rest = pose.rest
        if rest and (rest.on is None) == (rest.part is None):
            raise ValueError(f"{name}: rest is either on the floor or one part at a height")
    return rig.model_dump(by_alias=True, exclude_unset=True)
