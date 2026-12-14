import datetime as dt
from typing import Any

from sqlalchemy import Date, DateTime, Integer, String, Text
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column

from app.models.base import Base, Timestamps, user_fk


class Program(Timestamps, Base):
    """A training program agreed with the coach for several weeks (services/programs.py). Every week of the period
    is filled from its workouts without an AI call; only weights move. Plain data: manual mode can write one too."""

    __tablename__ = "programs"

    id: Mapped[int] = mapped_column(primary_key=True)
    user_id: Mapped[int] = user_fk()
    status: Mapped[str] = mapped_column(String(16), default="active")  # active | replaced
    name: Mapped[str] = mapped_column(String(96), default="")
    starts_on: Mapped[dt.date] = mapped_column(Date)  # a Monday
    weeks: Mapped[int] = mapped_column(Integer)
    # The program as the coach wrote it (propose_program, without confirm): goals, why, split, workouts, ...
    data: Mapped[dict[str, Any]] = mapped_column(JSONB, default=dict)
    # Next weight and reps per exercise id, set by the coach after each gym session: {"slug": {"weight", "reps", "why"}}
    targets: Mapped[dict[str, Any]] = mapped_column(JSONB, default=dict)
    # When the coach was asked for the review at the end of the period (once).
    review_at: Mapped[dt.datetime | None] = mapped_column(DateTime(timezone=True))
