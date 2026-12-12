from datetime import date
from typing import Any

from sqlalchemy import Boolean, Date, Integer, String, Text
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column

from app.models.base import Base, Timestamps, user_fk


class Profile(Timestamps, Base):
    __tablename__ = "profiles"

    id: Mapped[int] = mapped_column(primary_key=True)
    user_id: Mapped[int] = user_fk()
    statement: Mapped[str] = mapped_column(Text, default="")  # goal in own words
    items: Mapped[list[Any]] = mapped_column(JSONB, default=list)  # parsed goals and priorities
    constraints: Mapped[list[Any]] = mapped_column(JSONB, default=list)
    availability: Mapped[dict[str, Any]] = mapped_column(JSONB, default=dict)  # 7 days: on, slot
    # Weekly sets per muscle group, in display order: [{"label": "Core", "min": 8, "max": 14, "focus": true}]
    muscle_targets: Mapped[list[Any]] = mapped_column(JSONB, default=list)


class FocusNote(Timestamps, Base):
    __tablename__ = "focus_notes"

    id: Mapped[int] = mapped_column(primary_key=True)
    user_id: Mapped[int] = user_fk()
    kind: Mapped[str] = mapped_column(String(16))  # focus | complaint
    text: Mapped[str] = mapped_column(Text)
    since: Mapped[date] = mapped_column(Date)
    effect: Mapped[str] = mapped_column(Text, default="")
    active: Mapped[bool] = mapped_column(Boolean, default=True)


class OwnActivity(Timestamps, Base):
    __tablename__ = "own_activities"

    id: Mapped[int] = mapped_column(primary_key=True)
    user_id: Mapped[int] = user_fk()
    title: Mapped[str] = mapped_column(String(128))
    schedule: Mapped[dict[str, Any]] = mapped_column(JSONB, default=dict)  # once (date) or weekly (days)
    minutes: Mapped[int] = mapped_column(Integer)
    intensity: Mapped[str] = mapped_column(String(16))  # easy | moderate | hard
    loads: Mapped[list[Any]] = mapped_column(JSONB, default=list)  # loaded areas
