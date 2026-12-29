from sqlalchemy import Boolean, String, Text
from sqlalchemy.orm import Mapped, mapped_column

from app.models.base import Base, Timestamps, user_fk


class ExerciseRequest(Timestamps, Base):
    """An exercise somebody asked for by name because the library lacks it (services/exercise_requests.py).
    closed: taken off the list by the first account. It also keeps an own exercise or a swap of that name off it."""

    __tablename__ = "exercise_requests"

    id: Mapped[int] = mapped_column(primary_key=True)
    user_id: Mapped[int] = user_fk()
    name: Mapped[str] = mapped_column(String(128))
    note: Mapped[str] = mapped_column(Text, default="", server_default="")
    closed: Mapped[bool] = mapped_column(Boolean, default=False, server_default="false")
