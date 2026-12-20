"""The shared exercise library: loaded from data/seed/exercises.json (built by scripts/build_exercise_library.py
from Everkinetic and free-exercise-db). Loading is repeatable: it runs at every start and only updates."""
import json
import logging
from pathlib import Path
from typing import Any

from sqlalchemy import null, select
from sqlalchemy.orm import Session

from app.models import Exercise
from app.schemas.rig import check_rig

log = logging.getLogger(__name__)

LIBRARY_FILE = Path(__file__).resolve().parents[3] / "data" / "seed" / "exercises.json"
# Start and end pose per exercise for the coach's drawing, by slug. Written and looked at by hand.
RIGS_FILE = LIBRARY_FILE.with_name("exercise_rigs.json")
# Prerendered loop videos (Blender), by video entry with the library slugs each one shows.
# Written by scripts/import_exercise_videos.py; the files are in frontend/assets/videos/.
VIDEOS_FILE = LIBRARY_FILE.with_name("exercise_videos.json")
# The muscle names of the library and the body map (frontend/assets/svg/muscle-map.svg).
MUSCLES = ("abdominals", "abductors", "adductors", "biceps", "calves", "chest", "forearms", "glutes", "hamstrings",
           "lats", "lower back", "middle back", "neck", "obliques", "quadriceps", "shoulders", "traps", "triceps")


def muscle_text(primary: list[str], secondary: list[str]) -> str:
    """'Quadriceps, glutes, hamstrings' for the session card."""
    return ", ".join([*primary, *secondary][:4]).capitalize()


def set_muscles(e: Exercise, primary: list[str], secondary: list[str], checked: str) -> None:
    e.primary_muscles, e.secondary_muscles = list(primary), [m for m in secondary if m not in primary]
    e.muscles = [m.capitalize() for m in [*e.primary_muscles, *e.secondary_muscles]]
    e.muscles_checked = checked


def load_library(db: Session, path: Path | None = None) -> int:
    """Create or update every library exercise. Text the coach or the user wrote later (what, mistakes,
    easier, harder) is kept: only empty fields are filled from the file. Muscle lists the coach checked are
    kept too, unless the file has hand-checked ones (`checked: "hand"`)."""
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
            have[e.slug] = e
        e.name, e.kind, e.equipment, e.source = r["name"], r["kind"], r["equipment"], r["source"]
        e.category, e.logging, e.sides = r.get("category", "strength"), r.get("logging", "weight_reps"), r.get("sides", "both")
        e.pattern, e.level, e.defaults = r.get("pattern", ""), r.get("level", "beginner"), r.get("defaults") or {}
        e.alternatives, e.hidden = r.get("alternatives") or [], bool(r.get("hidden"))
        if e.muscles_checked != "coach" or r.get("checked"):
            set_muscles(e, r["primary"], r["secondary"], r.get("checked", ""))
        e.instructions = r["steps"]
        e.everkinetic_id = r["everkinetic"]
        if not e.what:
            e.what = r["what"]
        if not e.how:
            e.how = r["steps"]
        if not e.mistakes and r.get("tips"):
            e.mistakes = []  # tips are hints, not mistakes; kept in the file only
    load_rigs(have, path.with_name(RIGS_FILE.name))
    load_videos(have, path.with_name(VIDEOS_FILE.name))
    db.commit()
    return len(rows)


def load_rigs(exercises: dict[str, Exercise], path: Path) -> int:
    """Give the exercises their pose data from the file. Every pose is checked first (schemas/rig.py); one that
    fails is left out and logged, so a bad entry never reaches the drawing code. The file wins over what is
    stored: its poses were looked at by hand."""
    if not path.exists():
        return 0
    done = 0
    for slug, data in json.loads(path.read_text(encoding="utf-8")).items():
        e = exercises.get(slug)
        if e is None:
            log.warning("exercise_rigs.json: no exercise %s", slug)
            continue
        try:
            e.rig = check_rig(data)
            done += 1
        except ValueError as err:
            log.warning("exercise_rigs.json: %s left out: %s", slug, str(err).splitlines()[0])
    return done


def load_videos(exercises: dict[str, Exercise], path: Path) -> int:
    """Give the exercises their prerendered video from the file. The file is the whole truth: an exercise it no
    longer names loses its video (SQL NULL, so `video IS NULL` finds it)."""
    wanted: dict[str, dict[str, Any]] = {}
    if path.exists():
        for vid, row in json.loads(path.read_text(encoding="utf-8"))["videos"].items():
            video = {k: row[k] for k in ("male", "female") if row.get(k)}
            if not video:
                log.warning("exercise_videos.json: %s has no file", vid)
                continue
            video |= {"seconds": row.get("seconds"), "sides": row.get("sides"), "hold": bool(row.get("hold"))}
            for slug in row.get("slugs", []):
                if slug not in exercises:
                    log.warning("exercise_videos.json: no exercise %s", slug)
                    continue
                wanted[slug] = video
    for slug, e in exercises.items():
        if slug in wanted:
            e.video = wanted[slug]
        elif e.video is not None:
            e.video = null()
    return len(wanted)


def alternatives(db: Session, exercise: Exercise, missing: set[str], limit: int = 3) -> list[str]:
    """Names of exercises for the same job with equipment the gym has: the entry's own alternatives first (same
    main muscle and movement), then others that train the same main muscle with other equipment."""
    out: list[str] = []
    if exercise.alternatives:
        linked = {e.slug: e for e in db.scalars(select(Exercise).where(Exercise.slug.in_(exercise.alternatives)))}
        for slug in exercise.alternatives:
            e = linked.get(slug)
            if e is not None and not e.hidden and e.equipment not in missing and e.name not in out:
                out.append(e.name)
        if len(out) >= limit:
            return out[:limit]
    main = (exercise.primary_muscles or [None])[0]
    if main is None:
        return out
    rows = db.scalars(select(Exercise).where(Exercise.kind == exercise.kind, Exercise.slug != exercise.slug,
                                             Exercise.hidden.is_(False),
                                             Exercise.primary_muscles[0].astext == main).order_by(Exercise.slug))
    seen = {exercise.equipment}
    for e in rows:  # one per kind of equipment first, so a taken machine has a real alternative
        if e.equipment in seen or e.equipment in missing or e.name in out:
            continue
        seen.add(e.equipment)
        out.append(e.name)
        if len(out) == limit:
            break
    return out
