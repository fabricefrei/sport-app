from datetime import date, datetime
from typing import Any

from sqlalchemy import Boolean, Date, DateTime, Integer, String, Text, text
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column

from app.models.base import Base, Timestamps, user_fk


class Profile(Timestamps, Base):
    __tablename__ = "profiles"

    id: Mapped[int] = mapped_column(primary_key=True)
    user_id: Mapped[int] = user_fk()
    statement: Mapped[str] = mapped_column(Text, default="")  # goal in own words
    # When the goal text last changed: "today" or "the first week" in it are read from that day.
    statement_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    items: Mapped[list[Any]] = mapped_column(JSONB, default=list)  # parsed goals and priorities
    constraints: Mapped[list[Any]] = mapped_column(JSONB, default=list)
    availability: Mapped[dict[str, Any]] = mapped_column(JSONB, default=dict)  # 7 days: on, slot
    # Weekly sets per muscle group, in display order: [{"label": "Core", "min": 8, "max": 14, "focus": true}]
    muscle_targets: Mapped[list[Any]] = mapped_column(JSONB, default=list)
    # The weekly structure the user agreed with the coach before planning (services/approach.py); weekly plans
    # follow it, so a replan does not work it out again. None until agreed. Plain data: manual mode can write it too.
    approach: Mapped[dict[str, Any] | None] = mapped_column(JSONB)
    # Short notes the coach collected when getting started, by topic of the question template (ai/intake.py):
    # experience, sports, place, preferences, health, upcoming, data, start. Saved only after the user applied them.
    about: Mapped[dict[str, Any]] = mapped_column(JSONB, default=dict, server_default=text("'{}'::jsonb"))
    # When the user last changed what a plan is made from (goal, days, notes, gyms, own activities).
    # A plan saved before that is shown as out of date. Not `updated_at`: saving a plan writes the profile too.
    changed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    # Days without training the user marked (holiday, trip, ill), and what Undo of the last change by hand puts back:
    # services/by_hand.py
    days_off: Mapped[list[dict[str, Any]]] = mapped_column(JSONB, default=list, server_default=text("'[]'::jsonb"))
    last_change: Mapped[dict[str, Any] | None] = mapped_column(JSONB(none_as_null=True))
    # What the coach keeps when a session gets shorter: {"basis", "levels": {exercise id: key | normal | extra}}
    # (services/importance.py)
    importance: Mapped[dict[str, Any] | None] = mapped_column(JSONB(none_as_null=True))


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
