"""The shared exercise library: loaded from data/seed/exercises.json (built by scripts/build_exercise_library.py
from Everkinetic and free-exercise-db). Loading is repeatable: it runs at every start and only updates."""
import json
import logging
from collections.abc import Collection
from pathlib import Path
from typing import Any

from sqlalchemy import null, or_, select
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
           "lats", "lower back", "middle back", "neck", "obliques", "quadriceps", "serratus", "shoulders", "traps",
           "triceps")
LEVELS = {"beginner": 0, "intermediate": 1, "advanced": 2}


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
        e.family = r.get("family", "")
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
            if row.get("side") in ("left", "right"):  # the side a one-sided video works; the app mirrors it for the other
                video["side"] = row["side"]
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


def same_family(a: Exercise, b: Exercise) -> bool:
    return bool(a.family) and a.family == b.family


def swap_options(db: Session, exercise: Exercise, missing: set[str], user_id: int | None = None,
                 taken: Collection[str] = (), limit: int = 12) -> list[Exercise]:
    """What can stand in for an exercise with equipment the gym has, the closest first: the same family (a chest press
    for a chest press), then the same movement pattern, each loaded the same way first. Among equals each kind of
    equipment comes once before any comes twice (the exercise's own is probably taken), then what is not harder to
    learn, the entry's own alternatives, and one with a video."""
    main = (exercise.primary_muscles or [None])[0]
    linked = list(exercise.alternatives or [])
    fits = Exercise.slug.in_(linked)
    if main is not None:
        fits = or_(fits, Exercise.primary_muscles[0].astext == main)
    if exercise.family:
        fits = or_(fits, Exercise.family == exercise.family)
    rows = db.scalars(select(Exercise).where(
        fits, Exercise.kind == exercise.kind, Exercise.hidden.is_(False), Exercise.slug.not_in([exercise.slug, *taken]),
        Exercise.equipment.not_in(missing), or_(Exercise.owner_id.is_(None), Exercise.owner_id == user_id)))

    def harder(e: Exercise) -> int:
        return max(0, LEVELS.get(e.level, 0) - LEVELS.get(exercise.level, 0))

    def job(e: Exercise) -> tuple[bool, bool, bool]:
        return not same_family(e, exercise), e.pattern != exercise.pattern or harder(e) > 1, e.logging != exercise.logging

    def rank(e: Exercise) -> tuple[Any, ...]:
        return *job(e), harder(e), e.slug not in linked, not e.video, e.name

    ranked = sorted(rows, key=rank)
    seen, again = {exercise.equipment}, set()
    for e in ranked:
        if e.equipment in seen:
            again.add(e.slug)
        seen.add(e.equipment)
    return sorted(ranked, key=lambda e: (*job(e), e.slug in again))[:limit]  # stable: the rank stays within each part


def alternatives(db: Session, exercise: Exercise, missing: set[str], limit: int = 3) -> list[str]:
    """Names of the best exercises to swap to."""
    return [e.name for e in swap_options(db, exercise, missing, limit=limit)]

