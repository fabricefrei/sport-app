from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models import Gym, GymMissingEquipment, User


def gyms_view(db: Session, user: User) -> list[dict[str, Any]]:
    missing: dict[int, list[str]] = {}
    for m in db.scalars(select(GymMissingEquipment).where(GymMissingEquipment.user_id == user.id)
                        .order_by(GymMissingEquipment.id)):
        missing.setdefault(m.gym_id, []).append(m.item)
    gyms = db.scalars(select(Gym).where(Gym.user_id == user.id).order_by(Gym.id))
    return [{"id": str(g.id), "name": g.name, "note": g.note, "missing": missing.get(g.id, []), "active": g.active}
            for g in gyms]
