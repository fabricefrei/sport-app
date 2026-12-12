from datetime import datetime
from typing import Any

from sqlalchemy import DateTime, Float, ForeignKey, Integer, String, Text
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column

from app.models.base import Base, Timestamps, user_fk


class SetLog(Base):
    __tablename__ = "set_logs"

    id: Mapped[int] = mapped_column(primary_key=True)
    user_id: Mapped[int] = user_fk()
    session_id: Mapped[int] = mapped_column(
        ForeignKey("planned_sessions.id", ondelete="CASCADE"), index=True
    )
    planned_exercise_slug: Mapped[str | None] = mapped_column(ForeignKey("exercises.slug"))
    # What was actually done. A swap to something outside the library has no slug, only a name.
    exercise_slug: Mapped[str | None] = mapped_column(ForeignKey("exercises.slug"))
    exercise_name: Mapped[str | None] = mapped_column(String(160))
    set_number: Mapped[int] = mapped_column(Integer)
    weight: Mapped[float | None] = mapped_column(Float)
    reps: Mapped[int | None] = mapped_column(Integer)
    done_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))


class SessionResult(Timestamps, Base):
    __tablename__ = "session_results"

    id: Mapped[int] = mapped_column(primary_key=True)
    user_id: Mapped[int] = user_fk()
    session_id: Mapped[int] = mapped_column(
        ForeignKey("planned_sessions.id", ondelete="CASCADE"), index=True, unique=True
    )
    started_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    finished_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    duration_seconds: Mapped[int | None] = mapped_column(Integer)
    volume: Mapped[float | None] = mapped_column(Float)
    feel: Mapped[str | None] = mapped_column(String(32))
    highlights: Mapped[list[Any]] = mapped_column(JSONB, default=list)
    coach_note: Mapped[str] = mapped_column(Text, default="")
