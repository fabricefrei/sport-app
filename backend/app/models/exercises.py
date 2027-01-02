from typing import Any

from sqlalchemy import Boolean, ForeignKey, String, Text
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column

from app.models.base import Base, Timestamps


class Exercise(Timestamps, Base):
    """Exercise library. The only table shared by all users."""

    __tablename__ = "exercises"

    slug: Mapped[str] = mapped_column(String(96), primary_key=True)
    name: Mapped[str] = mapped_column(String(128))
    kind: Mapped[str] = mapped_column(String(16), default="strength", server_default="strength")  # strength | mobility
    # What the entry is (strength | hold | stretch | mobility; hold is kind strength, stretch and mobility are kind
    # mobility), how a set is logged (weight_reps | reps: weight optional, added on top | seconds), which sides
    # (both | each | alternating), movement pattern (squat, hinge, lunge, push_horizontal, push_vertical,
    # pull_horizontal, pull_vertical, carry, core, isolation; "" for stretches), level (beginner | intermediate |
    # advanced), defaults ({"sets", "reps": [low, high] or "seconds", "rest"}), alternatives (slugs for a swap) and
    # hidden (kept for old plans and logs, never offered). From data/seed/exercises.json (exercise-details.json).
    category: Mapped[str] = mapped_column(String(16), default="strength", server_default="strength")
    logging: Mapped[str] = mapped_column(String(16), default="weight_reps", server_default="weight_reps")
    sides: Mapped[str] = mapped_column(String(16), default="both", server_default="both")
    pattern: Mapped[str] = mapped_column(String(24), default="", server_default="")
    level: Mapped[str] = mapped_column(String(16), default="beginner", server_default="beginner")
    defaults: Mapped[dict[str, Any]] = mapped_column(JSONB, default=dict, server_default="{}")
    alternatives: Mapped[list[Any]] = mapped_column(JSONB, default=list, server_default="[]")
    hidden: Mapped[bool] = mapped_column(Boolean, default=False, server_default="false")
    # The movement it is one way of doing ("Chest press": barbell, dumbbells, machine), "" when none. Swaps offer the
    # same family first, the library and Progress show it together; weights and lines stay with each exercise.
    family: Mapped[str] = mapped_column(String(48), default="", server_default="")
    # An exercise a user added for themselves (source "own", slug "own-<user id>-<name>"): only that user sees and
    # plans it. NULL for the shared library.
    owner_id: Mapped[int | None] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    # The item a gym can lack ("Barbell", "Leg press machine"); empty for bodyweight exercises.
    equipment: Mapped[str] = mapped_column(String(64), default="", server_default="")
    # Everything it needs: groups of alternatives, one item of each has to be there (`library.needs`); NULL for an own
    # exercise, which has its `equipment` only.
    needs: Mapped[list[list[str]] | None] = mapped_column(JSONB(none_as_null=True))
    source: Mapped[str] = mapped_column(String(32), default="", server_default="")  # everkinetic | free-exercise-db | coach | sample (old demo-week rows, test fixture; never planned)
    muscles: Mapped[list[Any]] = mapped_column(JSONB, default=list)
    primary_muscles: Mapped[list[Any]] = mapped_column(JSONB, default=list)
    secondary_muscles: Mapped[list[Any]] = mapped_column(JSONB, default=list)
    # Who checked the muscle lists: "" not yet, "hand" (data/seed/muscle-overrides.json), "coach" (AI, after a program).
    muscles_checked: Mapped[str] = mapped_column(String(16), default="", server_default="")
    what: Mapped[str] = mapped_column(Text, default="")
    how: Mapped[list[Any]] = mapped_column(JSONB, default=list)
    mistakes: Mapped[list[Any]] = mapped_column(JSONB, default=list)
    easier: Mapped[str] = mapped_column(Text, default="")
    harder: Mapped[str] = mapped_column(Text, default="")
    instructions: Mapped[list[Any]] = mapped_column(JSONB, default=list)
    # Prerendered loop video (data/seed/exercise_videos.json): {"male", "female" (file names, either may be
    # missing), "seconds", "sides" (null | "each" | "alternating"), "hold" (a held position)}. SQL NULL when the exercise has none.
    video: Mapped[dict[str, Any] | None] = mapped_column(JSONB)
