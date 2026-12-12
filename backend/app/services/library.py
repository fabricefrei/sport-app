"""The shared exercise library: loaded from data/seed/exercises.json (built by scripts/build_exercise_library.py
from Everkinetic and free-exercise-db). Loading is repeatable: it runs at every start and only updates."""
import json
from pathlib import Path
from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models import Exercise

LIBRARY_FILE = Path(__file__).resolve().parents[3] / "data" / "seed" / "exercises.json"


def muscle_text(primary: list[str], secondary: list[str]) -> str:
    """'Quadriceps, glutes, hamstrings' for the session card."""
    return ", ".join([*primary, *secondary][:4]).capitalize()


def load_library(db: Session, path: Path | None = None) -> int:
    """Create or update every library exercise. Text the coach or the user wrote later (what, mistakes,
    easier, harder, poses) is kept: only empty fields are filled from the file."""
    path = path or LIBRARY_FILE
    if not path.exists():
        return 0
    rows: list[dict[str, Any]] = json.loads(path.read_text(encoding="utf-8"))
    have = {e.slug: e for e in db.scalars(select(Exercise))}
    for r in rows:
        e = have.get(r["slug"])
        if e is None:
            e = Exercise(slug=r["slug"], what="", how=[], mistakes=[], easier="", harder="")
            db.add(e)
        e.name, e.kind, e.equipment, e.source = r["name"], r["kind"], r["equipment"], r["source"]
        e.primary_muscles, e.secondary_muscles = r["primary"], r["secondary"]
        e.muscles = [m.capitalize() for m in [*r["primary"], *r["secondary"]]]
        e.instructions = r["steps"]
        e.everkinetic_id = r["everkinetic"]
        if not e.what:
            e.what = r["what"]
        if not e.how:
            e.how = r["steps"]
        if not e.mistakes and r.get("tips"):
            e.mistakes = []  # tips are hints, not mistakes; kept in the file only
    db.commit()
    return len(rows)


def alternatives(db: Session, exercise: Exercise, missing: set[str], limit: int = 3) -> list[str]:
    """Names of exercises that train the same main muscle with other equipment the gym has."""
    main = (exercise.primary_muscles or [None])[0]
    if main is None:
        return []
    rows = db.scalars(select(Exercise).where(Exercise.kind == exercise.kind, Exercise.slug != exercise.slug,
                                             Exercise.primary_muscles[0].astext == main).order_by(Exercise.slug))
    out: list[str] = []
    seen = {exercise.equipment}
    for e in rows:  # one per kind of equipment first, so a taken machine has a real alternative
        if e.equipment in seen or e.equipment in missing:
            continue
        seen.add(e.equipment)
        out.append(e.name)
        if len(out) == limit:
            break
    return out
