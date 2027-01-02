"""What each library entry says besides its texts (data/seed/exercise-details.json applied by
scripts/build_exercise_library.py): category, logging, sides, pattern, level, defaults, alternatives, hidden.
The library load stores them, search filters by them, hidden entries are never offered, and an exercise logged in
seconds is never planned or shown with kilograms."""
import json
import re
from types import SimpleNamespace

from app.services.library import LIBRARY_FILE

LIBRARY = json.loads(LIBRARY_FILE.read_text(encoding="utf-8"))
BY_SLUG = {e["slug"]: e for e in LIBRARY}


def test_every_entry_has_valid_details():
    for e in LIBRARY:
        assert e["category"] in ("strength", "hold", "stretch", "mobility"), e["slug"]
        assert e["logging"] in ("weight_reps", "reps", "seconds"), e["slug"]
        assert e["sides"] in ("both", "each", "alternating"), e["slug"]
        assert e["level"] in ("beginner", "intermediate", "advanced"), e["slug"]
        assert (e["kind"] == "mobility") == (e["category"] in ("stretch", "mobility")), e["slug"]
        assert (e["pattern"] == "") == (e["kind"] == "mobility"), e["slug"]
        assert e["defaults"]["sets"] >= 1 and ("seconds" in e["defaults"]) == (e["logging"] == "seconds"), e["slug"]
        assert all(a in BY_SLUG and not BY_SLUG[a]["hidden"] for a in e["alternatives"]), e["slug"]
        assert e["slug"] not in e["alternatives"]
    # the cases that showed kilograms before
    assert BY_SLUG["side-plank"]["logging"] == "seconds" and BY_SLUG["side-plank"]["sides"] == "each"
    assert BY_SLUG["isometric-neck-exercise-sides"]["category"] == "hold"
    assert BY_SLUG["knee-across-the-body"]["logging"] == "seconds"
    assert BY_SLUG["barbell-squat"]["pattern"] == "squat" and BY_SLUG["barbell-squat"]["logging"] == "weight_reps"
    assert BY_SLUG["pull-ups"]["logging"] == "reps" and BY_SLUG["pull-ups"]["pattern"] == "pull_vertical"
    assert BY_SLUG["brachialis-smr"]["name"] == "Upper arm foam rolling"
    # a double is hidden, the one it doubles is not
    assert BY_SLUG["hyperextensions-back-extensions"]["hidden"] and not BY_SLUG["hyperextensions"]["hidden"]


def _load(tmp_path, slugs):
    from app.db import SessionLocal
    from app.services.library import load_library

    rows = [BY_SLUG[s] for s in slugs]
    (tmp_path / "exercises.json").write_text(json.dumps(rows), encoding="utf-8")
    db = SessionLocal()
    load_library(db, tmp_path / "exercises.json")
    return db


def test_load_search_and_catalogue(client, make_user, tmp_path):
    from app.models import Exercise
    from app.services import exercises, planning

    slugs = ["barbell-squat", "goblet-squat", "leg-press", "side-plank", "hyperextensions",
             "hyperextensions-back-extensions", "knee-across-the-body"]
    with _load(tmp_path, slugs) as db:
        squat = db.get(Exercise, "barbell-squat")
        assert (squat.category, squat.logging, squat.pattern, squat.level) == ("strength", "weight_reps", "squat",
                                                                               "intermediate")
        assert squat.defaults == {"sets": 3, "reps": [6, 10], "rest": 120}
        assert db.get(Exercise, "hyperextensions-back-extensions").hidden

        found = {r["id"] for r in exercises.search(db, "hyperextension", limit=600)}
        assert "hyperextensions" in found and "hyperextensions-back-extensions" not in found
        assert {r["id"] for r in exercises.search(db, pattern="squat", limit=600)} >= {"barbell-squat", "goblet-squat"}
        assert all(r["category"] == "hold" for r in exercises.search(db, category="hold", limit=600))
        assert "side-plank" in {r["id"] for r in exercises.search(db, equipment="none", category="hold", limit=600)}
        assert "hyperextensions-back-extensions" not in planning.catalogue(db, set())

        alex = None
        from sqlalchemy import select

        from app.models import User
        make_user()
        alex = db.scalar(select(User).where(User.username == "alex"))
        view = exercises.exercise_view(db, alex, "barbell-squat")
        assert view["pattern"] == "squat" and view["logging"] == "weight_reps"
        assert all(not a["id"].startswith("hyperextensions-back") for a in view["alternatives"])


def test_an_exercise_logged_in_seconds_is_planned_as_a_hold(client, tmp_path):
    from app.models import Exercise
    from app.services import planning

    with _load(tmp_path, ["side-plank", "plank", "barbell-squat"]) as db:
        x = SimpleNamespace(sets=3, reps=25, hold_seconds=None, weight_kg=None, why="Side abs.", per_set=None)
        entry = planning.exercise_entry(db, db.get(Exercise, "side-plank"), x, {}, set())
        assert entry["seconds"] == 25 and entry["hold"] == "3 × 25 s" and "weight" not in entry
        x = SimpleNamespace(sets=3, reps=1, hold_seconds=None, weight_kg=None, why="Core.", per_set=None)
        entry = planning.exercise_entry(db, db.get(Exercise, "plank"), x, {}, set())
        assert entry["seconds"] == 40  # the entry's default: one "rep" of a plank says nothing about seconds


def test_the_exercises_the_owner_missed_are_in_with_his_settings():
    """Named by the owner on 2026-12-25: category, logging, sides, main muscle, helpers, equipment (the serratus is
    its own muscle since then, the rotator cuff since 2026-12-29)."""
    band = "Resistance band"
    wanted = {
        "Banded lateral walk": ("strength", "reps", "each", ["abductors"], ["glutes"], band),
        "Banded squat side tap": ("strength", "reps", "each", ["abductors"], ["glutes"], band),
        "Banded standing hip abduction": ("strength", "reps", "alternating", ["abductors"], ["glutes"], band),
        "Single-leg squat": ("strength", "reps", "each", ["quadriceps"], ["glutes"], ""),
        "Hamstring walkout": ("strength", "reps", "each", ["hamstrings"], ["glutes"], ""),
        "Spanish squat hold": ("hold", "seconds", "both", ["quadriceps"], ["glutes"], band),
        "Side plank with banded hip abduction": ("hold", "seconds", "each", ["abductors"], ["obliques"], band),
        "Single-leg Romanian deadlift to overhead press":
            ("strength", "weight_reps", "each", ["hamstrings"], ["shoulders"], "Weight plate"),
        "Copenhagen plank": ("hold", "seconds", "each", ["adductors"], ["obliques"], "Bench"),
        "Banded serratus punch": ("strength", "reps", "both", ["serratus"], ["shoulders", "chest"], band),
        "Serratus wall walk": ("strength", "reps", "alternating", ["serratus"],
                               ["shoulders", "middle back", "traps"], band),
        "Banded triceps pushdown": ("strength", "reps", "both", ["triceps"], [], band),
        "Prone T raise": ("strength", "reps", "both", ["traps"], ["shoulders", "rotator cuff"], ""),
        "Cable external rotation": ("strength", "weight_reps", "each", ["rotator cuff"], ["shoulders"], "Cable machine"),
        "High row": ("strength", "weight_reps", "both", ["middle back"], ["shoulders", "rotator cuff"], "Cable machine"),
    }
    rows = {r["name"]: r for r in json.loads(LIBRARY_FILE.read_text(encoding="utf-8"))}
    for name, settings in wanted.items():
        r = rows[name]
        assert (r["category"], r["logging"], r["sides"], r["primary"], r["secondary"], r["equipment"]) == settings, name
        assert r["what"] and r["steps"] and r["alternatives"] and not r["hidden"], name


def test_the_stretches_are_the_common_ones_and_cover_the_whole_body():
    """2026-12-29, the owner: what people usually do, the whole body covered. Rare ones, variants and doubles stay in
    the file for old plans and logs, but are not offered."""
    shown = [e for e in LIBRARY if e["category"] == "stretch" and not e["hidden"]]
    assert len(shown) == 33
    trained = {m for e in shown for m in e["primary"]}
    assert trained >= {"neck", "shoulders", "chest", "biceps", "triceps", "forearms", "middle back", "lats", "obliques",
                       "abdominals", "lower back", "glutes", "abductors", "adductors", "hip flexors", "quadriceps", "hamstrings", "calves"}
    for slug in ("standing-quad-stretch", "doorway-chest-stretch", "butterfly-stretch", "pigeon-stretch", "downward-dog",
                 "cobra-stretch", "wrist-flexor-stretch", "standing-it-band-stretch"):
        assert BY_SLUG[slug]["category"] == "stretch" and BY_SLUG[slug]["what"], slug
    assert BY_SLUG["hug-a-ball"]["hidden"] and BY_SLUG["one-handed-hang"]["hidden"]
    # never were stretches: abs work, and leg swings for the warm-up
    assert BY_SLUG["scissor-kick"]["pattern"] == "core" and BY_SLUG["toe-touchers"]["kind"] == "strength"
    assert BY_SLUG["front-leg-raises"]["category"] == "mobility" and BY_SLUG["side-leg-raises"]["logging"] == "reps"


def test_the_strength_exercises_are_the_common_ones_and_cover_the_whole_body():
    """2026-12-29, the owner: the same rule as for the stretches. What only a sample plan needed was replaced there."""
    shown = [e for e in LIBRARY if e["category"] in ("strength", "hold") and not e["hidden"]]
    assert len(shown) == 206 and len({e["name"] for e in shown}) == 206
    assert {m for e in shown for m in e["primary"]} == {
        "abdominals", "abductors", "adductors", "biceps", "calves", "chest", "forearms", "glutes", "hamstrings",
        "hip flexors", "lats", "lower back", "middle back", "neck", "obliques", "quadriceps", "rotator cuff",
        "serratus", "shins", "shoulders", "traps", "triceps"}
    # at home, without any equipment, there is something for legs, chest, shoulders, buttocks and belly
    bare = {e["primary"][0] for e in shown if not e["equipment"]}
    assert bare >= {"quadriceps", "calves", "chest", "shoulders", "glutes", "abdominals"}
    for slug in ("bulgarian-split-squat", "machine-chest-fly", "machine-row", "kettlebell-swing", "bird-dog", "wrist-curl"):
        assert BY_SLUG[slug]["what"] and BY_SLUG[slug]["steps"] and BY_SLUG[slug]["alternatives"], slug
    # less counterweight is progress: kilograms would count the wrong way round, so it has none
    assert BY_SLUG["assisted-pull-up"]["logging"] == "reps" and "machine" not in BY_SLUG["assisted-pull-up"]["equipment"]


def test_body_weight_exercises_have_an_easier_and_a_harder_version():
    """2027-01-02, the owner approved the ladders: these steps were missing. Each stands in the movement of its neighbours."""
    steps = [("incline-push-up", "push-ups", "feet-elevated-push-up"), ("pike-push-up", "feet-elevated-pike-push-up"),
             ("assisted-dip", "chest-dips"), ("negative-pull-up", "chin-up", "pull-ups"),
             ("inverted-row-knees-bent", "inverted-row", "inverted-row-feet-elevated"), ("reverse-lunge", "lunges"),
             ("step-up", "bulgarian-split-squat", "single-leg-squat"),
             ("bridging", "single-leg-glute-bridge", "single-leg-hip-thrust"),
             ("stability-ball-leg-curl", "hamstring-walkout", "nordic-curl-lowering-only", "natural-glute-ham-raise"),
             ("bodyweight-calf-raise", "single-leg-calf-raise"), ("copenhagen-plank-knee-on-bench", "copenhagen-plank"),
             ("plank", "hollow-hold"), ("side-plank-on-knees", "side-plank"),
             ("supermans", "back-extension-stability-ball", "hyperextensions")]
    for ladder in steps:
        rows = [BY_SLUG[s] for s in ladder]
        assert len({r["family"] for r in rows}) == 1 and not any(r["hidden"] for r in rows), ladder
        assert all(r["logging"] in ("reps", "seconds") and r["steps"] for r in rows), ladder
        assert len({r["primary"][0] for r in rows}) == 1, ladder
    # the source described the lat pulldown machine, not the exercise done on the floor
    assert "pulldown" not in " ".join(BY_SLUG["natural-glute-ham-raise"]["steps"])


def test_a_corrected_text_reaches_an_exercise_loaded_before(client, tmp_path):
    from sqlalchemy import select

    from app.models import Exercise

    slugs = ["natural-glute-ham-raise", "plank"]
    db = _load(tmp_path, slugs)
    nordic, plank = (db.scalar(select(Exercise).where(Exercise.slug == s)) for s in slugs)
    nordic.instructions, nordic.how = ["Old text."], ["Old text."]
    plank.how = ["Written later."]
    db.commit()
    db.close()
    db = _load(tmp_path, slugs)
    nordic, plank = (db.scalar(select(Exercise).where(Exercise.slug == s)) for s in slugs)
    assert nordic.how == BY_SLUG["natural-glute-ham-raise"]["steps"] and plank.how == ["Written later."]
    db.close()


def test_no_sample_plan_names_a_hidden_exercise():
    text = (LIBRARY_FILE.parent / "sample_plans.json").read_text(encoding="utf-8")
    words = set(re.findall(r"[a-z0-9-]+", text))
    assert not {e["slug"] for e in LIBRARY if e["hidden"]} & words


def test_every_strength_exercise_belongs_to_one_movement():
    """The same movement with other equipment is one family: swaps offer it first, the library and Progress group it."""
    shown = [e for e in LIBRARY if e["category"] in ("strength", "hold") and not e["hidden"]]
    assert all(e["family"] for e in shown) and len({e["family"] for e in shown}) == 49
    assert not [e["slug"] for e in LIBRARY if e["family"] and (e["hidden"] or e["kind"] != "strength")]
    press = {e["slug"] for e in shown if e["family"] == "Chest press"}
    assert press == {"bench-press", "bench-press-dumbbell", "machine-bench-press", "smith-machine-bench-press", "push-ups",
                     "incline-push-up", "feet-elevated-push-up", "band-chest-press", "floor-press"}
    assert set(BY_SLUG["machine-bench-press"]["alternatives"]) <= press
