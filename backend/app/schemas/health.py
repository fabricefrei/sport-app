"""What the Android app reads from Health Connect on the phone and hands to the server (services/health_connect.py)."""
import datetime as dt
from typing import Annotated

from pydantic import AwareDatetime, BaseModel, Field, model_validator

RecordId = Annotated[str, Field(min_length=1, max_length=64)]
Samples = Annotated[list[tuple[float, float]], Field(max_length=90_000)]  # [seconds since the start, value]


class HealthSpanIn(BaseModel):
    """One recording as listed on the phone: enough to tell whether the app has it already."""
    id: RecordId
    type: int = 0  # android.health.connect ExerciseSessionType
    start: AwareDatetime
    end: AwareDatetime

    @model_validator(mode="after")
    def _a_day_at_most(self):
        if not dt.timedelta(0) < self.end - self.start <= dt.timedelta(hours=24):
            raise ValueError("a recording ends after it starts and lasts a day at most")
        return self


class HealthListIn(BaseModel):
    sessions: list[HealthSpanIn] = Field(max_length=2000)


class HealthSessionIn(HealthSpanIn):
    title: str = Field(default="", max_length=400)
    app: str = Field(default="", max_length=200)  # package name of the app that wrote it
    distanceM: float | None = Field(default=None, ge=0, le=2_000_000)
    elevationM: float | None = Field(default=None, ge=0, le=20_000)
    hr: Samples = []  # bpm
    speed: Samples = []  # m/s
    power: Samples = []  # W
