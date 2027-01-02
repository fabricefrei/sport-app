"""The shared exercise library: loaded from data/seed/exercises.json (built by scripts/build_exercise_library.py
from Everkinetic and free-exercise-db). Loading is repeatable: it runs at every start and only updates."""
import json
import logging
import re
from collections.abc import Collection
from pathlib import Path
from typing import Any

from sqlalchemy import null, or_, select
from sqlalchemy.orm import Session

from app.models import Exercise

log = logging.getLogger(__name__)

LIBRARY_FILE = Path(__file__).resolve().parents[3] / "data" / "seed" / "exercises.json"
# Prerendered loop videos (Blender), by video entry with the library slugs each one shows.
# Written by scripts/import_exercise_videos.py; the files are in frontend/assets/videos/.
VIDEOS_FILE = LIBRARY_FILE.with_name("exercise_videos.json")
# The muscle names of the library and the body map (frontend/assets/svg/muscle-map.svg).
MUSCLES = ("abdominals", "abductors", "adductors", "biceps", "calves", "chest", "forearms", "glutes", "hamstrings",
           "hip flexors", "lats", "lower back", "middle back", "neck", "obliques", "quadriceps", "rotator cuff", "serratus",
           "shins", "shoulders", "traps", "triceps")
LEVELS = {"beginner": 0, "intermediate": 1, "advanced": 2}


# ---- what an exercise needs -------------------------------------------------------------------------------------
def needs(e: Exercise) -> list[list[str]]:
    """Everything that has to be there, as groups of alternatives: a bench press is [[Barbell], [Bench], [Squat rack]],
    a one-arm row [[Dumbbells, Kettlebell]]. An own exercise has its one piece of equipment only. A chair, a table, a sofa
    and a wall are always there and never named."""
    return e.needs if e.needs is not None else [[e.equipment]] if e.equipment else []


def lacking(e: Exercise, missing: Collection[str]) -> str:
    """What a gym that lacks `missing` has not got for this exercise, '' when it can be done there."""
    return next((group[0] for group in needs(e) if all(item in missing for item in group)), "")


def uses(e: Exercise, missing: Collection[str]) -> str:
    """The piece of equipment to name for it at this gym: the exercise's own, the kettlebell where there are no dumbbells,
    the bench of a crunch done on one."""
    return next((next((i for i in group if i not in missing), group[0]) for group in needs(e)), e.equipment)


def name_at(e: Exercise, equipment: str) -> str:
    """Its name with what is used: "One-arm dumbbell row" done with a kettlebell is a "One-arm kettlebell row"."""
    if equipment != "Kettlebell" or e.equipment != "Dumbbells":
        return e.name
    return re.sub(r"dumbbells?", lambda m: "Kettlebell" if m[0][0] == "D" else "kettlebell", e.name, flags=re.IGNORECASE)


def needs_text(e: Exercise) -> str:
    """"Dumbbells or kettlebell, bench" for the exercise page; its one piece of equipment where a chair does as well."""
    text = ", ".join(" or ".join(group) for group in needs(e)) or e.equipment
    return text[:1] + text[1:].lower().replace("t-bar", "T-bar")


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
        e.family, e.needs = r.get("family", ""), r.get("needs")
        if e.muscles_checked != "coach" or r.get("checked"):
            set_muscles(e, r["primary"], r["secondary"], r.get("checked", ""))
        if not e.how or e.how == e.instructions:  # empty or from an older file: nobody wrote it by hand
            e.how = r["steps"]
        e.instructions = r["steps"]
        if not e.what:
            e.what = r["what"]
        if not e.mistakes and r.get("tips"):
            e.mistakes = []  # tips are hints, not mistakes; kept in the file only
    load_videos(have, path.with_name(VIDEOS_FILE.name))
    db.commit()
    return len(rows)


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
    for a chest press), then the same movement pattern, each loaded the same way first, and for one with a weight a band
    before none at all. Every main muscle of the other one counts: a row stands in for a pulldown, because it trains the
    lats too; one that trains them first comes before it. Among equals each kind of equipment comes once before any comes
    twice (the exercise's own is probably taken), then what is not harder to learn, the entry's own alternatives, and one
    with a video."""
    main = (exercise.primary_muscles or [None])[0]
    linked = list(exercise.alternatives or [])
    fits = Exercise.slug.in_(linked)
    if main is not None:
        fits = or_(fits, Exercise.primary_muscles.contains([main]))
    if exercise.family:
        fits = or_(fits, Exercise.family == exercise.family)
    rows = (e for e in db.scalars(select(Exercise).where(
        fits, Exercise.kind == exercise.kind, Exercise.hidden.is_(False), Exercise.slug.not_in([exercise.slug, *taken]),
        or_(Exercise.owner_id.is_(None), Exercise.owner_id == user_id))) if not lacking(e, missing))

    def harder(e: Exercise) -> int:
        return max(0, LEVELS.get(e.level, 0) - LEVELS.get(exercise.level, 0))

    def job(e: Exercise) -> tuple[bool, ...]:
        return (not same_family(e, exercise), e.pattern != exercise.pattern or harder(e) > 1, e.logging != exercise.logging,
                bool(exercise.equipment) and not e.equipment, main is not None and (e.primary_muscles or [None])[0] != main)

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

