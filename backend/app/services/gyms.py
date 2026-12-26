import datetime as dt
from typing import Any

from sqlalchemy import delete, select, update
from sqlalchemy.orm import Session

from app.models import Exercise, Gym, GymMissingEquipment, PlannedSession, SessionResult, User
from app.services import clock
from app.services import profile as profile_svc
from app.services.plan import NotFound
from app.services.training import Conflict


def gyms_view(db: Session, user: User) -> list[dict[str, Any]]:
    missing: dict[int, list[str]] = {}
    for m in db.scalars(select(GymMissingEquipment).where(GymMissingEquipment.user_id == user.id)
                        .order_by(GymMissingEquipment.id)):
        missing.setdefault(m.gym_id, []).append(m.item)
    gyms = db.scalars(select(Gym).where(Gym.user_id == user.id).order_by(Gym.id))
    return [{"id": str(g.id), "name": g.name, "note": g.note, "missing": missing.get(g.id, []), "active": g.active}
            for g in gyms]


def find(db: Session, user: User, gym_id: str) -> Gym:
    gym = db.scalar(select(Gym).where(Gym.user_id == user.id, Gym.id == int(gym_id))) if gym_id.isdigit() else None
    if gym is None:
        raise NotFound(gym_id)
    return gym


def _name_is_free(db: Session, user: User, name: str, but: Gym | None = None) -> None:
    if not name.strip():
        raise Conflict("Give the gym a name.")
    if any(g.id != (but.id if but else None) and g.name.strip().lower() == name.strip().lower()
           for g in db.scalars(select(Gym).where(Gym.user_id == user.id))):
        raise Conflict(f"You already have a gym called {name.strip()}.")


def _missing_at(db: Session, gym: Gym | None) -> set[str]:
    return set(db.scalars(select(GymMissingEquipment.item).where(GymMissingEquipment.gym_id == gym.id))) if gym else set()


def _active(db: Session, user: User) -> Gym | None:
    return db.scalar(select(Gym).where(Gym.user_id == user.id, Gym.active))


def lacking(db: Session, user: User, sessions: list[PlannedSession], today: dt.date) -> list[str]:
    """What the open sessions use although the gym the user trains at does not have it: only then does a change of the
    gym make a plan out of date. Read from the sessions themselves, so taking a tick off by mistake and putting it back
    leaves nothing behind. What planning again would not replace (a session added on top of the program, one at another
    gym this once) is left out, or the hint would never go away."""
    from app.services import planning  # late: it imports this module's neighbours

    gym = _active(db, user)
    missing = _missing_at(db, gym)
    out: list[str] = []
    for s in sessions if missing else []:
        content = s.content or {}
        if s.status != "planned" or s.date < today or s.gym_id not in (None, gym.id) or content.get("extra"):
            continue
        items = [i for x in content.get("exercises", []) if (i := x.get("equipment")) in missing and i not in out]
        if items and not planning._started(db, s):
            out += dict.fromkeys(items)
    return out


def _is_back(db: Session, user: User, items: set[str]) -> None:
    """The gym has these again. That matters only to a program whose exercises were replaced for want of them: then the
    plan counts as out of date and planning again brings them back."""
    from app.services import programs

    p = programs.active(db, user) if items else None
    if p is None:
        return
    slugs = {x["exercise"] for w in programs.all_workouts(p.data) for x in w.get("exercises") or []}
    wanted = set(db.scalars(select(Exercise.slug).where(Exercise.slug.in_(slugs), Exercise.equipment.in_(items))))
    planned = {x.get("id") for content in db.scalars(select(PlannedSession.content).where(
        PlannedSession.user_id == user.id, PlannedSession.date >= clock.today())) for x in (content or {}).get("exercises", [])}
    if wanted - planned:
        profile_svc.touch(db, user)


def _train_at(db: Session, user: User, old: Gym | None, new: Gym | None) -> None:
    """The user trains at `new` instead of `old`: what is planned from today on is there now. The exercises stay; what
    the new gym lacks shows in `lacking`."""
    gone = _missing_at(db, old) - _missing_at(db, new)
    was = PlannedSession.gym_id == old.id if old else PlannedSession.gym_id.is_(None)
    started = select(SessionResult.session_id).where(SessionResult.user_id == user.id)
    db.execute(update(PlannedSession).where(
        PlannedSession.user_id == user.id, PlannedSession.kind == "strength", PlannedSession.status == "planned",
        PlannedSession.date >= clock.today(), was, PlannedSession.id.not_in(started)
    ).values(gym_id=new.id if new else None).execution_options(synchronize_session="fetch"))
    _is_back(db, user, gone)


def add(db: Session, user: User, name: str, note: str = "") -> list[dict[str, Any]]:
    """A new gym starts with full equipment. The first gym becomes the active one."""
    _name_is_free(db, user, name)
    first = db.scalar(select(Gym).where(Gym.user_id == user.id).limit(1)) is None
    gym = Gym(user_id=user.id, name=name.strip(), note=note.strip(), active=first)
    db.add(gym)
    if first:
        db.flush()
        _train_at(db, user, None, gym)
    db.commit()
    return gyms_view(db, user)


def change(db: Session, user: User, gym_id: str, name: str | None = None, note: str | None = None,
           missing: list[str] | None = None) -> list[dict[str, Any]]:
    """Edit a gym: its name, its note, everything it does not have. None leaves that part as it is."""
    gym = find(db, user, gym_id)
    if name is not None:
        _name_is_free(db, user, name, but=gym)
        gym.name = name.strip()
    if note is not None:
        gym.note = note.strip()
    if missing is not None:
        wanted = list(dict.fromkeys(m.strip() for m in missing if m.strip()))
        rows = {m.item: m for m in db.scalars(select(GymMissingEquipment).where(GymMissingEquipment.gym_id == gym.id))}
        for item in rows.keys() - set(wanted):
            db.delete(rows[item])
        db.add_all(GymMissingEquipment(user_id=user.id, gym_id=gym.id, item=i) for i in wanted if i not in rows)
        if gym.active:
            _is_back(db, user, rows.keys() - set(wanted))
    db.commit()
    return gyms_view(db, user)


def remove(db: Session, user: User, gym_id: str) -> list[dict[str, Any]]:
    """Another gym becomes active if this one was, and takes over what is planned. Sessions done there lose the gym name."""
    gym = find(db, user, gym_id)
    if gym.active:
        other = db.scalar(select(Gym).where(Gym.user_id == user.id, Gym.id != gym.id).order_by(Gym.id))
        if other is not None:
            other.active = True
        _train_at(db, user, gym, other)
    db.delete(gym)
    db.commit()
    return gyms_view(db, user)


def make_active(db: Session, user: User, gym: Gym) -> None:
    before = _active(db, user)
    if before is not gym:
        for g in db.scalars(select(Gym).where(Gym.user_id == user.id)):
            g.active = g.id == gym.id
        _train_at(db, user, before, gym)


def set_active(db: Session, user: User, gym_id: str) -> list[dict[str, Any]]:
    make_active(db, user, find(db, user, gym_id))
    db.commit()
    return gyms_view(db, user)


def mark_missing(db: Session, user: User, gym_id: str, item: str) -> list[dict[str, Any]]:
    gym = find(db, user, gym_id)
    return change(db, user, gym_id, missing=[*sorted(_missing_at(db, gym)), item])


def readd(db: Session, user: User, gym_id: str, item: str) -> list[dict[str, Any]]:
    gym = find(db, user, gym_id)
    return change(db, user, gym_id, missing=sorted(_missing_at(db, gym) - {item}))
