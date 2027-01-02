"""Body weight: optional entries for progress, and the load of bodyweight exercises.

Entries are `metrics` rows with metric "body_weight", one per day (a second entry on the same day corrects it).
`source` says where an entry came from: "manual" now; an import (e.g. Garmin) can add its own source later.
Nothing needs a body weight: without one, bodyweight exercises count only the weight added to them, as before.
"""
import datetime as dt
from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models import Metric, User
from app.services import clock, fmt
from app.services.plan import NotFound

METRIC = "body_weight"
MIN_KG, MAX_KG = 25.0, 300.0
MAX_YEARS_BACK = 20  # room for an old diary, not for a mistyped year

# Share of body weight an exercise moves, for volume and the estimated max. The logged weight of these
# exercises is what is added on top (a belt, a vest); 0 means body weight only. The shares are common
# estimates, not measurements: hanging and dipping move all of it, a push-up about two thirds, a row
# or a dip with the feet on the floor about half.
BODYWEIGHT_SHARE = {
    "pull-ups": 1.0, "chin-up": 1.0, "wide-grip-chin-up": 1.0, "narrow-parallel-grip-chin-ups": 1.0,
    "chest-dips": 1.0, "tricep-dips-using-body-weight": 1.0,
    "bench-dips": 0.5, "inverted-row": 0.5,
    "push-ups": 0.65, "close-triceps-pushup": 0.65, "bosu-ball-push-up": 0.65, "one-armed-biased-push-up": 0.65,
    "push-ups-with-feet-on-exercise-ball": 0.7,
    "incline-push-up": 0.5, "pike-push-up": 0.65, "feet-elevated-push-up": 0.7, "feet-elevated-pike-push-up": 0.7,
    "inverted-row-knees-bent": 0.4, "inverted-row-feet-elevated": 0.6,
}


def share(slug: str | None) -> float:
    return BODYWEIGHT_SHARE.get(slug or "", 0.0)


def load(slug: str | None, added: float | None, body: float | None) -> float:
    """Kilograms moved in one rep: added weight, plus the body weight share when the body weight is known."""
    return (added or 0) + (share(slug) * body if body else 0)


def _rows(db: Session, user: User) -> list[Metric]:
    return list(db.scalars(select(Metric).where(Metric.user_id == user.id, Metric.metric == METRIC)
                           .order_by(Metric.measured_on.desc(), Metric.id.desc())))


def latest(db: Session, user: User) -> Metric | None:
    return db.scalar(select(Metric).where(Metric.user_id == user.id, Metric.metric == METRIC)
                     .order_by(Metric.measured_on.desc(), Metric.id.desc()).limit(1))


def on(db: Session, user: User, day: dt.date) -> float | None:
    """The body weight that applies on a day: the last entry up to that day, else the first one after it."""
    m = db.scalar(select(Metric).where(Metric.user_id == user.id, Metric.metric == METRIC, Metric.measured_on <= day)
                  .order_by(Metric.measured_on.desc(), Metric.id.desc()).limit(1)) or db.scalar(
        select(Metric).where(Metric.user_id == user.id, Metric.metric == METRIC)
        .order_by(Metric.measured_on, Metric.id).limit(1))
    return m.value if m else None


def view(db: Session, user: User) -> dict[str, Any]:
    rows = _rows(db, user)
    out: dict[str, Any] = {"latest": None, "entries": [
        {"id": m.id, "date": m.measured_on.isoformat(), "label": fmt.day_month(m.measured_on), "kg": m.value,
         "source": m.source or "manual"} for m in rows]}
    if rows:
        now, first = rows[0], rows[-1]
        diff = round(now.value - first.value, 1)
        out["latest"] = {"kg": now.value, "date": now.measured_on.isoformat(), "label": fmt.day_month(now.measured_on),
                         "change": f"{fmt.signed(diff)} kg since {fmt.day_month(first.measured_on)}" if len(rows) > 1 else ""}
    return out


def _check(kg: float, day: dt.date) -> float:
    from app.services.training import Conflict  # late: training imports this module

    if not MIN_KG <= kg <= MAX_KG:
        raise Conflict(f"A body weight between {fmt.number(MIN_KG)} and {fmt.number(MAX_KG)} kg, please.")
    if day > clock.today():
        raise Conflict("A body weight can't be entered for a day in the future.")
    if day < (first := clock.today() - dt.timedelta(days=365 * MAX_YEARS_BACK)):
        raise Conflict(f"Check the year: the earliest day is {fmt.day_month(first)} {first.year}.")
    return round(kg, 1)


def _on_day(db: Session, user: User, day: dt.date) -> Metric | None:
    return db.scalar(select(Metric).where(Metric.user_id == user.id, Metric.metric == METRIC, Metric.measured_on == day))


def add(db: Session, user: User, kg: float, day: dt.date | None = None) -> dict[str, Any]:
    day = day or clock.today()
    kg = _check(kg, day)
    m = _on_day(db, user, day)
    if m is None:
        db.add(Metric(user_id=user.id, metric=METRIC, value=kg, measured_on=day, source="manual"))
    else:
        m.value, m.source = kg, "manual"
    db.commit()
    return view(db, user)


def _own(db: Session, user: User, entry_id: int) -> Metric:
    m = db.get(Metric, entry_id)
    if m is None or m.user_id != user.id or m.metric != METRIC:
        raise NotFound(str(entry_id))
    return m


def update(db: Session, user: User, entry_id: int, kg: float, day: dt.date) -> dict[str, Any]:
    m = _own(db, user, entry_id)
    kg = _check(kg, day)
    other = _on_day(db, user, day)
    if other is not None and other.id != m.id:
        db.delete(other)  # one entry per day: the edited one replaces what was there
        db.flush()
    m.value, m.measured_on, m.source = kg, day, "manual"
    db.commit()
    return view(db, user)


def delete(db: Session, user: User, entry_id: int) -> dict[str, Any]:
    db.delete(_own(db, user, entry_id))
    db.commit()
    return view(db, user)
