import re
from typing import Any

from sqlalchemy import ColumnElement, func, or_, select
from sqlalchemy.orm import Session

from app.models import Exercise, GymMissingEquipment, Metric, PlannedSession, SetLog, User
from app.services import fmt
from app.services.library import MUSCLES, set_muscles, swap_options
from app.services.plan import NotFound, find_session
from app.services.training import Conflict


def visible(user_id: int | None) -> ColumnElement[bool]:
    """The shared library plus the user's own exercises (none of another user's)."""
    if user_id is None:
        return Exercise.owner_id.is_(None)
    return or_(Exercise.owner_id.is_(None), Exercise.owner_id == user_id)


def get_exercise(db: Session, slug: str, user: User | None = None) -> Exercise:
    e = db.get(Exercise, slug)
    if e is None or e.owner_id is not None and (user is None or e.owner_id != user.id):
        raise NotFound(slug)
    return e


def exercise_view(db: Session, user: User, slug: str) -> dict[str, Any]:
    e = get_exercise(db, slug, user)
    rows = db.scalars(select(Metric).where(Metric.user_id == user.id, Metric.metric == f"e1rm:{slug}")
                      .order_by(Metric.measured_on, Metric.id))
    alts = {a.slug: a for a in db.scalars(select(Exercise).where(Exercise.slug.in_(e.alternatives or []),
                                                                  Exercise.hidden.is_(False)))}
    return {
        "id": e.slug, "name": e.name, "muscles": e.muscles, "what": e.what, "how": e.how or e.instructions, "mistakes": e.mistakes,
        "easier": e.easier, "harder": e.harder, "kind": e.kind, "equipment": e.equipment,
        **details_of(e), "own": e.owner_id is not None,
        "alternatives": [{"id": a.slug, "name": a.name, "equipment": a.equipment, "video": bool(a.video)}
                         for slug in e.alternatives or [] if (a := alts.get(slug))],
        "history": [{"label": fmt.day_month(m.measured_on), "e1rm": m.value} for m in rows],
    }


def details_of(e: Exercise) -> dict[str, Any]:
    """What the entry says besides its texts: category, how it is logged, sides, pattern, level, defaults."""
    return {"category": e.category, "logging": e.logging, "sides": e.sides, "pattern": e.pattern, "level": e.level,
            "defaults": e.defaults or {}, "primary": e.primary_muscles, "secondary": e.secondary_muscles}


def media_of(e: Exercise) -> dict[str, Any]:
    out: dict[str, Any] = {}
    if e.everkinetic_id:
        out["everkinetic"] = {"id": e.everkinetic_id}
    out |= {"name": e.name, "primary": e.primary_muscles, "secondary": e.secondary_muscles,
            "instructions": e.instructions}
    if e.rig is not None:
        out["rig"] = e.rig
    if e.video:
        out["video"] = {**{k: f"assets/videos/{e.video[k]}" for k in ("male", "female") if e.video.get(k)},
                        "seconds": e.video.get("seconds"), "sides": e.video.get("sides"),
                        "hold": bool(e.video.get("hold"))}
        if e.video.get("side"):
            out["video"]["side"] = e.video["side"]
    return out


def media_view(db: Session, slug: str, user: User | None = None) -> dict[str, Any]:
    return media_of(get_exercise(db, slug, user))


def all_media_view(db: Session, slugs: list[str] | None = None, user: User | None = None) -> dict[str, Any]:
    """Muscles and pictures by slug: for the given exercises, or (no list) for every exercise with a drawing or
    a video."""
    query = select(Exercise).where(visible(user.id if user else None)).order_by(Exercise.slug)
    if slugs:
        query = query.where(Exercise.slug.in_(slugs))
    else:
        query = query.where((Exercise.rig.is_not(None)) | (Exercise.everkinetic_id.is_not(None))
                            | (Exercise.video.is_not(None)))
    return {e.slug: {k: v for k, v in media_of(e).items() if k != "instructions"} for e in db.scalars(query)}


def row_of(e: Exercise) -> dict[str, Any]:
    """One exercise in a list to pick from. `load`: kg, added kg or none, as in a session."""
    from app.services import planning  # late: it imports this module's neighbours

    return {"id": e.slug, "name": e.name, "kind": e.kind, "category": e.category, "logging": e.logging,
            "sides": e.sides, "pattern": e.pattern, "level": e.level, "primary": e.primary_muscles,
            "equipment": e.equipment, "drawing": bool(e.everkinetic_id or e.rig), "video": bool(e.video),
            "own": e.owner_id is not None, "load": planning.load_kind(e, {"seconds": e.logging == "seconds"})}


def swaps(db: Session, user: User, session_slug: str, slug: str) -> list[dict[str, Any]]:
    """What to do instead of an exercise of this session, the closest first: only what the session's gym has, and
    nothing the session already holds."""
    s = find_session(db, user, session_slug)
    missing = set(db.scalars(select(GymMissingEquipment.item).where(
        GymMissingEquipment.user_id == user.id, GymMissingEquipment.gym_id == s.gym_id)))
    taken = [x["id"] for x in s.content.get("exercises", [])]
    return [row_of(e) for e in swap_options(db, get_exercise(db, slug, user), missing, user.id, taken)]


def search(db: Session, q: str = "", muscle: str = "", kind: str = "", limit: int = 40, category: str = "",
           pattern: str = "", equipment: str = "", video: bool = False, user_id: int | None = None) -> list[dict[str, Any]]:
    """Library search by words in the name, main muscle, kind, category, movement pattern, equipment ("none" for
    bodyweight) and whether there is a video. Hidden entries (doubles, odd ones) are never offered. With a user,
    that user's own exercises are found too. Small rows."""
    query = select(Exercise).where(Exercise.hidden.is_(False), visible(user_id)
                                   ).order_by(Exercise.name)
    for word in q.lower().split():
        query = query.where(Exercise.name.ilike(f"%{word}%"))
    if muscle:
        query = query.where(Exercise.primary_muscles.contains([muscle.lower()]))
    if kind:
        query = query.where(Exercise.kind == kind)
    if category:
        query = query.where(Exercise.category == category)
    if pattern:
        query = query.where(Exercise.pattern == pattern)
    if equipment:
        query = query.where(Exercise.equipment == ("" if equipment == "none" else equipment))
    if video:
        query = query.where(Exercise.video.is_not(None))
    return [row_of(e) for e in db.scalars(query.limit(limit))]


# ---- the user's own exercises ------------------------------------------------------------------------------
KINDS = {"strength": "strength", "hold": "strength", "stretch": "mobility", "mobility": "mobility"}
DEFAULTS = {"strength": {"sets": 3, "reps": [8, 12], "rest": 90}, "hold": {"sets": 3, "seconds": 30, "rest": 45},
            "stretch": {"sets": 2, "seconds": 30, "rest": 0}, "mobility": {"sets": 2, "reps": [8, 12], "rest": 0}}


def _slug(db: Session, user: User, name: str) -> str:
    base = f"own-{user.id}-" + (re.sub(r"[^a-z0-9]+", "-", name.lower()).strip("-")[:60] or "exercise")
    slug, n = base, 2
    while db.get(Exercise, slug) is not None:
        slug, n = f"{base}-{n}", n + 1
    return slug


def _apply(e: Exercise, data: Any) -> None:
    e.name, e.category, e.kind = data.name.strip(), data.category, KINDS[data.category]
    e.logging = "seconds" if data.category in ("hold", "stretch") and data.logging != "reps" else data.logging
    e.sides, e.equipment = data.sides, data.equipment.strip()
    e.pattern = "" if e.kind == "mobility" else (data.pattern or ("core" if data.primary[0] in ("abdominals", "obliques")
                                                                  else "isolation"))
    e.what, e.how, e.instructions = data.what.strip(), [h.strip() for h in data.how if h.strip()], []
    d = dict(DEFAULTS[data.category])
    if e.logging == "seconds" and "seconds" not in d:
        d = {"sets": d["sets"], "seconds": 30, "rest": d["rest"]}
    elif e.logging != "seconds" and "seconds" in d:
        d = {"sets": d["sets"], "reps": [8, 12], "rest": d["rest"]}
    e.defaults = d
    set_muscles(e, list(data.primary), list(data.secondary), "hand")


def check_own(data: Any) -> None:
    bad = [m for m in [*data.primary, *data.secondary] if m not in MUSCLES]
    if bad:
        raise ValueError(f"Unknown muscle: {', '.join(bad)}")


def _check_name(db: Session, user: User, name: str, slug: str = "") -> None:
    """Two own exercises with one name could not be told apart in a list."""
    same = db.scalar(select(Exercise.slug).where(
        Exercise.owner_id == user.id, Exercise.hidden.is_(False), Exercise.slug != slug,
        func.lower(Exercise.name) == name.strip().lower()).limit(1))
    if same is not None:
        raise Conflict(f"You already have an exercise called {name.strip()}.")


def create_own(db: Session, user: User, data: Any) -> dict[str, Any]:
    check_own(data)
    _check_name(db, user, data.name)
    e = Exercise(slug=_slug(db, user, data.name), source="own", owner_id=user.id, mistakes=[], easier="", harder="",
                 alternatives=[], hidden=False, level="beginner")
    _apply(e, data)
    db.add(e)
    db.commit()
    return exercise_view(db, user, e.slug)


def _own(db: Session, user: User, slug: str) -> Exercise:
    e = db.get(Exercise, slug)
    if e is None or e.owner_id != user.id or e.hidden:
        raise NotFound(slug)
    return e


def update_own(db: Session, user: User, slug: str, data: Any) -> dict[str, Any]:
    check_own(data)
    e = _own(db, user, slug)
    _check_name(db, user, data.name, slug)
    _apply(e, data)
    db.commit()
    return exercise_view(db, user, e.slug)


def _used(db: Session, slugs: set[str]) -> dict[str, dict[str, Any]]:
    """How often and when last each of these exercises was planned or logged, over every user."""
    out: dict[str, dict[str, Any]] = {}

    def count(slug: str, day: Any) -> None:
        row = out.setdefault(slug, {"times": 0, "last": None})
        row["times"] += 1
        row["last"] = max(filter(None, [row["last"], day]), default=None)

    if not slugs:
        return out
    for s in db.scalars(select(PlannedSession).where(PlannedSession.kind.in_(("strength", "mobility")))):
        for x in (s.content or {}).get("exercises", []):
            if x.get("id") in slugs:
                count(x["id"], s.date)
    return out


def delete_own(db: Session, user: User, slug: str) -> None:
    """Remove an own exercise. One that is in a plan or a log stays for them (hidden: not offered any more)."""
    e = _own(db, user, slug)
    logged = db.scalar(select(SetLog.id).where(or_(SetLog.exercise_slug == slug, SetLog.planned_exercise_slug == slug))
                       .limit(1))
    if logged is not None or _used(db, {slug}):
        e.hidden = True
    else:
        db.delete(e)
    db.commit()


def is_admin(db: Session, user: User) -> bool:
    """The first account (the one the app was set up with) looks after the shared library."""
    return db.scalar(select(User.id).order_by(User.id).limit(1)) == user.id


def unlisted(db: Session, user: User) -> list[dict[str, Any]]:
    """Exercises people use that the shared library lacks: own exercises that were planned or logged, and what
    was logged by name in a swap ("Something else"). For the admin, to add them to data/seed later."""
    if not is_admin(db, user):
        raise Conflict("Only the first account sees this list.")
    owners = {u.id: u.display_name for u in db.scalars(select(User))}
    own = {e.slug: e for e in db.scalars(select(Exercise).where(Exercise.owner_id.is_not(None)))}
    used = _used(db, set(own))
    for log in db.scalars(select(SetLog).where(or_(SetLog.exercise_slug.in_(own), SetLog.planned_exercise_slug.in_(own)))):
        slug = log.exercise_slug if log.exercise_slug in own else log.planned_exercise_slug
        row = used.setdefault(slug, {"times": 0, "last": None})
        row["times"] += 1
        row["last"] = max(filter(None, [row["last"], log.done_at.date() if log.done_at else None]), default=None)
    out = [{"name": own[slug].name, "kind": "own", "id": slug, "by": owners.get(own[slug].owner_id, ""),
            "category": own[slug].category, "equipment": own[slug].equipment, "primary": own[slug].primary_muscles,
            "times": u["times"], "last": u["last"].isoformat() if u["last"] else None} for slug, u in used.items()]
    swaps: dict[str, dict[str, Any]] = {}
    for log in db.scalars(select(SetLog).where(SetLog.exercise_name.is_not(None), SetLog.exercise_slug.is_(None))):
        key = log.exercise_name.strip().lower()
        row = swaps.setdefault(key, {"name": log.exercise_name.strip(), "kind": "swap", "id": None,
                                     "by": owners.get(log.user_id, ""), "category": "", "equipment": "", "primary": [],
                                     "times": 0, "last": None})
        row["times"] += 1
        day = log.done_at.date().isoformat() if log.done_at else None
        row["last"] = max(filter(None, [row["last"], day]), default=None)
    out += swaps.values()
    return sorted(out, key=lambda r: (-r["times"], r["name"].lower()))
