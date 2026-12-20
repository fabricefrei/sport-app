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
    alts = {a.slug: a for a in db.scalars(select(Exercise).where(Exercise.slug.in_(e.alternatives or []),
                                                                  Exercise.hidden.is_(False)))}
    return {
        "name": e.name, "muscles": e.muscles, "what": e.what, "how": e.how or e.instructions, "mistakes": e.mistakes,
        "easier": e.easier, "harder": e.harder, "kind": e.kind, "equipment": e.equipment,
        **details_of(e),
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
    return out


def media_view(db: Session, slug: str) -> dict[str, Any]:
    return media_of(get_exercise(db, slug))


def all_media_view(db: Session, slugs: list[str] | None = None) -> dict[str, Any]:
    """Muscles and pictures by slug: for the given exercises, or (no list) for every exercise with a drawing or
    a video."""
    query = select(Exercise).order_by(Exercise.slug)
    if slugs:
        query = query.where(Exercise.slug.in_(slugs))
    else:
        query = query.where((Exercise.rig.is_not(None)) | (Exercise.everkinetic_id.is_not(None))
                            | (Exercise.video.is_not(None)))
    return {e.slug: {k: v for k, v in media_of(e).items() if k != "instructions"} for e in db.scalars(query)}


def search(db: Session, q: str = "", muscle: str = "", kind: str = "", limit: int = 40, category: str = "",
           pattern: str = "", equipment: str = "", video: bool = False) -> list[dict[str, Any]]:
    """Library search by words in the name, main muscle, kind, category, movement pattern, equipment ("none" for
    bodyweight) and whether there is a video. Hidden entries (doubles, odd ones) are never offered. Small rows."""
    query = select(Exercise).where(Exercise.hidden.is_(False), Exercise.source != "sample").order_by(Exercise.name)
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
    return [{"id": e.slug, "name": e.name, "kind": e.kind, "category": e.category, "logging": e.logging,
             "sides": e.sides, "pattern": e.pattern, "level": e.level, "primary": e.primary_muscles,
             "equipment": e.equipment, "drawing": bool(e.everkinetic_id or e.rig), "video": bool(e.video)}
            for e in db.scalars(query.limit(limit))]
