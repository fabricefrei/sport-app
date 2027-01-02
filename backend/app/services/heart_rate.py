"""The heart-rate zones of a user: Garmin's, else from the max heart rate they typed in, else from an estimate by age.

The age is used once and never stored. An estimate can be off by more than ten beats, so it only shows where a zone lies
while training; recordings are measured against Garmin's zones or a max heart rate the user knows (garmin_sync.saved_hr_zones).
"""
from typing import Any

from sqlalchemy.orm import Session

from app.models import User

SHARES = (0.5, 0.6, 0.7, 0.8, 0.9)  # floors of zones 1-5 as a share of the max, as Garmin sets them without anything better


def by_age(age: int) -> int:
    """Tanaka, Monahan, Seals 2001: 208 - 0.7 x age."""
    return round(208 - 0.7 * age)


def floors(max_hr: int) -> list[int]:
    return [round(max_hr * s) for s in SHARES]


def known(user: User) -> list[int] | None:
    """The zone floors from a max heart rate the user knows, not from an estimate."""
    return floors(user.max_hr) if user.max_hr and not user.max_hr_by_age else None


def view(user: User) -> dict[str, Any]:
    from app.services.garmin_sync import garmin_hr_zones  # late: it imports this module

    garmin = garmin_hr_zones(user)
    return {"zones": garmin or (floors(user.max_hr) if user.max_hr else []), "max": user.max_hr,
            "from": "garmin" if garmin else "" if not user.max_hr else "age" if user.max_hr_by_age else "you"}


def save(db: Session, user: User, max_hr: int | None, age: int | None) -> dict[str, Any]:
    """Nothing given takes it out again."""
    user.max_hr = max_hr or (by_age(age) if age else None)
    user.max_hr_by_age = bool(age and not max_hr)
    db.commit()
    return view(user)
