from typing import Any

from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from app.models import Gym, GymMissingEquipment, User
from app.services.plan import NotFound


def gyms_view(db: Session, user: User) -> list[dict[str, Any]]:
    missing: dict[int, list[str]] = {}
    for m in db.scalars(select(GymMissingEquipment).where(GymMissingEquipment.user_id == user.id)
                        .order_by(GymMissingEquipment.id)):
        missing.setdefault(m.gym_id, []).append(m.item)
    gyms = db.scalars(select(Gym).where(Gym.user_id == user.id).order_by(Gym.id))
    return [{"id": str(g.id), "name": g.name, "note": g.note, "missing": missing.get(g.id, []), "active": g.active}
            for g in gyms]


def _gym(db: Session, user: User, gym_id: str) -> Gym:
    gym = db.scalar(select(Gym).where(Gym.user_id == user.id, Gym.id == int(gym_id))) if gym_id.isdigit() else None
    if gym is None:
        raise NotFound(gym_id)
    return gym


def set_active(db: Session, user: User, gym_id: str) -> list[dict[str, Any]]:
    gym = _gym(db, user, gym_id)
    for g in db.scalars(select(Gym).where(Gym.user_id == user.id)):
        g.active = g.id == gym.id
    db.commit()
    return gyms_view(db, user)


def mark_missing(db: Session, user: User, gym_id: str, item: str) -> list[dict[str, Any]]:
    gym = _gym(db, user, gym_id)
    item = item.strip()
    if not db.scalar(select(GymMissingEquipment).where(GymMissingEquipment.gym_id == gym.id,
                                                       GymMissingEquipment.item == item)):
        db.add(GymMissingEquipment(user_id=user.id, gym_id=gym.id, item=item))
        db.commit()
    return gyms_view(db, user)


def readd(db: Session, user: User, gym_id: str, item: str) -> list[dict[str, Any]]:
    gym = _gym(db, user, gym_id)
    db.execute(delete(GymMissingEquipment).where(GymMissingEquipment.gym_id == gym.id,
                                                 GymMissingEquipment.user_id == user.id,
                                                 GymMissingEquipment.item == item))
    db.commit()
    return gyms_view(db, user)
