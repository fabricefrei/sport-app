import datetime as dt
from typing import Any

from sqlalchemy import Date, ForeignKey, Integer, String, Text, UniqueConstraint, text
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column

from app.models.base import Base, Timestamps, user_fk


class PlanWeek(Timestamps, Base):
    __tablename__ = "plan_weeks"
    __table_args__ = (UniqueConstraint("user_id", "week_start"),)

    id: Mapped[int] = mapped_column(primary_key=True)
    user_id: Mapped[int] = user_fk()
    week_start: Mapped[dt.date] = mapped_column(Date)
    label: Mapped[str] = mapped_column(String(128), default="")
    split: Mapped[str] = mapped_column(String(64), default="")
    split_reason: Mapped[str] = mapped_column(Text, default="")
    # Workouts the user took out of this week, to undo it and to keep them out (services/delete_planned.py)
    deleted: Mapped[list[dict[str, Any]]] = mapped_column(JSONB, default=list, server_default=text("'[]'::jsonb"))


class PlannedSession(Timestamps, Base):
    __tablename__ = "planned_sessions"
    __table_args__ = (UniqueConstraint("user_id", "slug"),)

    id: Mapped[int] = mapped_column(primary_key=True)
    user_id: Mapped[int] = user_fk()
    week_id: Mapped[int | None] = mapped_column(
        ForeignKey("plan_weeks.id", ondelete="SET NULL"), index=True
    )
    slug: Mapped[str] = mapped_column(String(96))  # unique per user, used in URLs
    date: Mapped[dt.date] = mapped_column(Date, index=True)
    kind: Mapped[str] = mapped_column(String(16))  # strength | mobility | endurance | other
    sport: Mapped[str] = mapped_column(String(32), default="")
    title: Mapped[str] = mapped_column(String(160))
    minutes: Mapped[int] = mapped_column(Integer, default=0)
    gym_id: Mapped[int | None] = mapped_column(ForeignKey("gyms.id", ondelete="SET NULL"))
    summary: Mapped[str] = mapped_column(Text, default="")
    status: Mapped[str] = mapped_column(String(16), default="planned")  # planned|done|skipped|moved
    content: Mapped[dict[str, Any]] = mapped_column(JSONB, default=dict)
    moved_from: Mapped[dt.date | None] = mapped_column(Date)
