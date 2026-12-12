from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models import Exercise, Metric, User
from app.services import fmt
from app.services.plan import NotFound


def get_exercise(db: Session, slug: str) -> Exercise:
    e = db.get(Exercise, slug)
    if e is None:
        raise NotFound(slug)
    return e


def exercise_view(db: Session, user: User, slug: str) -> dict[str, Any]:
    e = get_exercise(db, slug)
    rows = db.scalars(select(Metric).where(Metric.user_id == user.id, Metric.metric == f"e1rm:{slug}")
                      .order_by(Metric.measured_on, Metric.id))
    return {
        "name": e.name, "muscles": e.muscles, "what": e.what, "how": e.how, "mistakes": e.mistakes,
        "easier": e.easier, "harder": e.harder,
        "history": [{"label": fmt.day_month(m.measured_on), "e1rm": m.value} for m in rows],
    }


def media_of(e: Exercise) -> dict[str, Any]:
    out: dict[str, Any] = {}
    if e.everkinetic_id:
        out["everkinetic"] = {"id": e.everkinetic_id}
    out |= {"name": e.name, "primary": e.primary_muscles, "secondary": e.secondary_muscles,
            "instructions": e.instructions}
    if e.rig is not None:
        out["rig"] = e.rig
    return out


def media_view(db: Session, slug: str) -> dict[str, Any]:
    return media_of(get_exercise(db, slug))


def all_media_view(db: Session) -> dict[str, Any]:
    rows = db.scalars(select(Exercise).where((Exercise.rig.is_not(None)) | (Exercise.everkinetic_id.is_not(None)))
                      .order_by(Exercise.slug))
    return {e.slug: media_of(e) for e in rows}
