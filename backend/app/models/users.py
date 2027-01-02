from datetime import datetime
from typing import Any

from sqlalchemy import Boolean, DateTime, ForeignKey, Integer, String, false, func, text
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column

from app.models.base import Base, Timestamps, user_fk


class User(Timestamps, Base):
    __tablename__ = "users"

    id: Mapped[int] = mapped_column(primary_key=True)
    username: Mapped[str] = mapped_column(String(64), unique=True)
    display_name: Mapped[str] = mapped_column(String(128))
    password_hash: Mapped[str] = mapped_column(String(256))
    # The body map the muscle pictures use: "male" or "female" (Settings › Body map).
    body_map: Mapped[str] = mapped_column(String(8), default="male", server_default="male")
    # The coach writes a few sentences after a workout (Settings › Coach). Off saves those tokens; it still sets weights.
    coach_note: Mapped[bool] = mapped_column(Boolean, default=False, server_default=false())
    # "fixed": every workout has its weekday; "any": the week is a list, done in any order (services/any_day.py)
    training_days: Mapped[str] = mapped_column(String(8), default="fixed", server_default="fixed")
    # The highest heart rate, typed in or estimated from the age; the zones come from it while Garmin gives none
    # (services/heart_rate.py)
    max_hr: Mapped[int | None] = mapped_column(Integer)
    max_hr_by_age: Mapped[bool] = mapped_column(Boolean, default=False, server_default=false())
    # Sports the user added to the list of data/seed/sports.json (services/sports.py): [{key, name, kind, icon, effort, hidden}]
    sports: Mapped[list[dict[str, Any]]] = mapped_column(JSONB, default=list, server_default=text("'[]'::jsonb"))


class AuthSession(Base):
    __tablename__ = "auth_sessions"

    id: Mapped[int] = mapped_column(primary_key=True)
    user_id: Mapped[int] = user_fk()
    token_hash: Mapped[str] = mapped_column(String(64), unique=True)
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class UserSettings(Timestamps, Base):
    __tablename__ = "user_settings"

    id: Mapped[int] = mapped_column(primary_key=True)
    user_id: Mapped[int] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), index=True, unique=True
    )
    ai_mode: Mapped[str] = mapped_column(String(16), default="ai")  # ai | manual
    ai_provider: Mapped[str | None] = mapped_column(String(32))  # anthropic | openai_compatible
    ai_model: Mapped[str | None] = mapped_column(String(128))
    ai_base_url: Mapped[str | None] = mapped_column(String(256))


class ApiToken(Base):
    """Access token for the MCP server (Claude Desktop, Claude Code, ...). Only the hash is stored."""
    __tablename__ = "api_tokens"

    id: Mapped[int] = mapped_column(primary_key=True)
    user_id: Mapped[int] = user_fk()
    name: Mapped[str] = mapped_column(String(64))
    token_hash: Mapped[str] = mapped_column(String(64), unique=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    last_used_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
