"""Build the exercise library seed from two open data sets (run by hand when the sources change).

    python3 scripts/build_exercise_library.py <everkinetic checkout> <free-exercise-db checkout>

    python3 scripts/build_exercise_library.py --muscles-only   # re-apply the muscle corrections only
    python3 scripts/build_exercise_library.py --details-only   # re-apply the details (category, logging, ...) only

Writes data/seed/exercises.json and copies the Everkinetic drawings to frontend/assets/everkinetic/.
The muscle lists of common lifts are then corrected from data/seed/muscle-overrides.json (hand-checked:
Everkinetic allows one main muscle, so a barbell squat came in without the glutes). Last, every entry gets its
details (category, logging, sides, pattern, level, defaults, alternatives, hidden, family) from rules, corrected by hand
in data/seed/exercise-details.json. Entries neither set has (balance exercises, a few machines) are written by hand
in data/seed/extra-exercises.json.

- Everkinetic (https://github.com/everkinetic/data, CC BY-SA 4.0): every exercise that has a start
  and an end drawing. The drawings are copied unchanged; the app shows the credit next to them.
- free-exercise-db (https://github.com/yuhonas/free-exercise-db, public domain): all stretches, plus
  a short list of staple core, neck, back and glute exercises Everkinetic lacks. Text only: these
  have no drawing (the app shows the muscle map and the steps).
"""
import json
import re
import shutil
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
OVERRIDES = ROOT / "data" / "seed" / "muscle-overrides.json"
DETAILS = ROOT / "data" / "seed" / "exercise-details.json"
EXTRAS = ROOT / "data" / "seed" / "extra-exercises.json"
MUSCLES = {"abdominals", "abductors", "adductors", "biceps", "calves", "chest", "forearms", "glutes", "hamstrings",
           "lats", "lower back", "middle back", "neck", "obliques", "quadriceps", "serratus", "shoulders", "traps",
           "triceps"}
MUSCLE_FIX = {
    "gluts": ["glutes"], "hamstring": ["hamstrings"], "trapezius": ["traps"], "forearm": ["forearms"],
    "forerm": ["forearms"], "bicpes": ["biceps"], "should": ["shoulders"], "core": ["abdominals"],
    "lower abdominals": ["abdominals"], "lateral deltoid": ["shoulders"],
    "rear deltoid": ["shoulders"], "posterior deltoid": ["shoulders"], "back": ["middle back", "lats"],
    "upper back": ["middle back", "traps"], "hip abductors": ["abductors"], "arms": ["biceps", "triceps"],
    "neck extensors": ["neck"], "neck flexors": ["neck"], "neck side flexors": ["neck"],
}
# Everkinetic equipment word -> the item a gym can lack (shown in the app, marked missing per gym).
GEAR = {
    "barbell": "Barbell", "barbell or dumbbell": "Barbell", "dumbbell": "Dumbbells", "dumbbells": "Dumbbells",
    "dumbell": "Dumbbells", "weight": "Dumbbells", "cable": "Cable machine", "cable machine": "Cable machine",
    "v-bar": "Cable machine", "smith machine": "Smith machine", "bar": "Pull-up bar", "parallel bars": "Dip bars",
    "exercise band": "Resistance band", "bands": "Resistance band", "band": "Resistance band",
    "exercise ball": "Exercise ball", "swiss ball": "Exercise ball", "stability ball": "Exercise ball",
    "bosu ball": "Bosu ball", "medicine ball": "Medicine ball", "weight plate": "Weight plate",
    "t-bar machine": "T-bar row", "hyperextension bench": "Hyperextension bench", "balance board": "Balance board",
    "chest machine": "Chest press machine", "butterfly machine": "Butterfly machine",
    "bench press machine": "Chest press machine", "flat bench": "Bench", "bench": "Bench",
    "incline bench": "Incline bench", "decline bench": "Decline bench",
    # free-exercise-db
    "kettlebells": "Kettlebell", "e-z curl bar": "EZ bar", "foam roll": "Foam roller", "body only": "", "body": "",
    "other": "", "machine": "Machine",
}
MACHINES = [  # word in the exercise title -> the machine it needs
    ("hack squat", "Hack squat machine"), ("leg press", "Leg press machine"), ("lying squat", "Leg press machine"),
    ("leg curl", "Leg curl machine"), ("leg extension", "Leg extension machine"), ("calf", "Calf raise machine"),
    ("calves", "Calf raise machine"), ("abductor", "Hip abductor machine"), ("adductor", "Hip adductor machine"),
    ("hip adduction", "Hip adductor machine"), ("preacher", "Preacher curl machine"), ("curl", "Biceps curl machine"),
    ("dip", "Dip machine"), ("triceps extension", "Triceps machine"), ("bench press", "Chest press machine"),
    ("chest press", "Chest press machine"), ("reverse hyperextension", "Reverse hyperextension machine"),
    ("glute kickback", "Glute machine"), ("ab crunch", "Ab crunch machine"),
]
TITLE_GEAR = [("trap bar", "Trap bar"), (" plate ", "Weight plate"), ("machine", "Machine")]
MAIN_ORDER = ["Smith machine", "Barbell", "Trap bar", "EZ bar", "Dumbbells", "Kettlebell", "Cable machine", "T-bar row",
              "Chest press machine", "Butterfly machine", "Hyperextension bench", "Pull-up bar", "Dip bars",
              "Resistance band", "Exercise ball", "Bosu ball", "Medicine ball", "Weight plate", "Balance board",
              "Foam roller", "Incline bench", "Decline bench", "Bench"]
EXTRA_STRENGTH = [  # staples from free-exercise-db that Everkinetic lacks
    "Plank", "Dead Bug", "Side Bridge", "Face Pull", "Pallof Press", "Pallof Press With Rotation",
    "Standing Cable Wood Chop", "Russian Twist", "Reverse Crunch", "Cable Crunch", "Ab Roller", "Hanging Leg Raise",
    "Barbell Hip Thrust", "Barbell Glute Bridge", "Butt Lift (Bridge)", "Single Leg Glute Bridge", "Pull Through",
    "Goblet Squat", "Split Squat with Dumbbells", "Wide-Grip Lat Pulldown", "Close-Grip Front Lat Pulldown",
    "Straight-Arm Pulldown", "Bent Over Barbell Row", "One-Arm Dumbbell Row", "Bent Over Two-Dumbbell Row",
    "Inverted Row", "Chin-Up", "Standing Military Press", "Dumbbell Shoulder Press", "Side Lateral Raise",
    "Reverse Flyes", "Band Pull Apart", "External Rotation with Band", "Isometric Neck Exercise - Front And Back",
    "Isometric Neck Exercise - Sides", "Lying Face Down Plate Neck Resistance", "Lying Face Up Plate Neck Resistance",
    "Seated Head Harness Neck Resistance", "Hyperextensions (Back Extensions)", "Reverse Hyperextension",
    "Natural Glute Ham Raise", "Stiff-Legged Dumbbell Deadlift", "Kettlebell One-Legged Deadlift",
    "One-Arm Kettlebell Swings", "Trap Bar Deadlift", "Mountain Climbers", "Farmer's Walk", "Standing Calf Raises",
    "Dumbbell Step Ups", "Bodyweight Squat", "Glute Kickback", "Superman", "Scapular Pull-Up", "Kettlebell Windmill",
    "Lying Leg Curls", "Seated Leg Curl", "Leg Extensions", "Hip Extension with Bands", "Monster Walk",
]


def slugify(text: str) -> str:
    return re.sub(r"-+", "-", re.sub(r"[^a-z0-9]+", "-", text.lower())).strip("-")


def sentence(text: str) -> str:
    text = re.sub(r"\s+", " ", text.replace("’", "'")).strip()
    keep = {"EZ", "JM", "SMR", "IT"}
    words = [w if w in keep else w.lower() for w in text.split(" ")]
    out = " ".join(words)
    return out[:1].upper() + out[1:]


def muscles(values) -> list[str]:
    out: list[str] = []
    for value in values:
        for part in (p.strip().lower() for p in str(value or "").split(",")):
            for m in MUSCLE_FIX.get(part, [part]):
                if m in MUSCLES and m not in out:
                    out.append(m)
    return out


def gear(words: list[str], title: str) -> tuple[str, list[str]]:
    items: list[str] = []
    for w in words:
        item = GEAR.get(str(w or "").strip().lower(), "")
        if item == "Machine":  # too vague to mark missing: name the machine after the exercise
            item = next((name for key, name in MACHINES if key in title.lower()), "Machine")
        if item and item not in items:
            items.append(item)
    if not items:  # the source names no equipment ("other", "machine"): read it from the title
        low = title.lower()
        named = next((name for key, name in TITLE_GEAR if key in low), "")
        if named == "Machine":
            named = next((name for key, name in MACHINES if key in low), "")
        if named:
            items.append(named)
    machine = next((i for i in items if i.endswith(" machine") and i not in MAIN_ORDER), "")
    main = machine or next((m for m in MAIN_ORDER if m in items), items[0] if items else "")
    if main == "Machine":
        main = ""
    return main, items


def everkinetic(src: Path, out_dir: Path) -> list[dict]:
    rows = []
    for e in json.loads((src / "exercises.json").read_text(encoding="utf-8")):
        frames = [src / "dist" / "svg" / f"{e['id_num']}-{phase}.svg" for phase in ("relaxation", "tension")]
        primary = muscles([e.get("primary")])
        if not all(f.exists() for f in frames) or not primary or not e.get("steps"):
            continue
        for f in frames:
            shutil.copyfile(f, out_dir / f.name)
        main, items = gear(e.get("equipment") or [], e["title"])
        rows.append({
            "slug": slugify(e["name"]), "name": sentence(e["title"]), "kind": "strength",
            "type": "compound" if "compound" in str(e.get("type")) else "isolation",
            "primary": primary, "secondary": [m for m in muscles(e.get("secondary") or []) if m not in primary],
            "equipment": main, "gear": items, "what": (e.get("primer") or "").strip(),
            "steps": [s.strip() for s in e["steps"] if s.strip()], "tips": [t.strip() for t in e.get("tips") or [] if t.strip()],
            "everkinetic": e["id_num"], "source": "everkinetic",
        })
    return rows


def free_exercise_db(src: Path, taken: set[str]) -> list[dict]:
    rows, wanted = [], {n.lower() for n in EXTRA_STRENGTH}
    found = set()
    for f in sorted((src / "exercises").glob("*.json")):
        e = json.loads(f.read_text(encoding="utf-8"))
        stretch = e["category"] == "stretching"
        if not stretch and e["name"].lower() not in wanted:
            continue
        found.add(e["name"].lower())
        slug = slugify(e["name"])
        primary = muscles(e["primaryMuscles"])
        if slug in taken or not primary or not e.get("instructions"):
            continue
        main, items = gear([e.get("equipment")], e["name"])
        rows.append({
            "slug": slug, "name": sentence(e["name"]), "kind": "mobility" if stretch else "strength",
            "type": "compound" if e.get("mechanic") == "compound" else "isolation",
            "primary": primary, "secondary": [m for m in muscles(e["secondaryMuscles"]) if m not in primary],
            "equipment": main, "gear": items, "what": "", "steps": [s.strip() for s in e["instructions"] if s.strip()],
            "tips": [], "everkinetic": None, "source": "free-exercise-db",
        })
        taken.add(slug)
    missing = sorted(wanted - found)
    if missing:
        print("not in free-exercise-db:", ", ".join(missing))
    return rows


def with_extras(rows: list[dict]) -> list[dict]:
    """The rows with the hand-written entries of extra-exercises.json (new or as the file has them now), by slug."""
    extras = json.loads(EXTRAS.read_text(encoding="utf-8"))["exercises"]
    slugs = {e["slug"] for e in extras}
    assert not any(r["slug"] in slugs and r["source"] != "app" for r in rows), "an extra entry now has a source"
    for e in extras:
        assert all(m in MUSCLES for m in e["primary"] + e["secondary"]), e["slug"]
        e |= {"gear": [e["equipment"]] if e["equipment"] else [], "everkinetic": None, "source": "app", "checked": "hand"}
    return sorted([r for r in rows if r["slug"] not in slugs] + extras, key=lambda r: r["slug"])


def apply_muscle_overrides(rows: list[dict]) -> int:
    """Replace the muscle lists of the exercises named in muscle-overrides.json. Returns how many changed."""
    fixes = json.loads(OVERRIDES.read_text(encoding="utf-8"))
    by_slug = {r["slug"]: r for r in rows}
    for slug, group in fixes["exercises"].items():
        lists = fixes[group]
        assert all(m in MUSCLES for m in lists["primary"] + lists["secondary"]), group
        by_slug[slug]["primary"] = list(lists["primary"])
        by_slug[slug]["secondary"] = [m for m in lists["secondary"] if m not in lists["primary"]]
        by_slug[slug]["checked"] = "hand"  # the library load keeps these over a coach check
    return len(fixes["exercises"])


# ---- details: what each entry says besides its muscles -------------------------------------------------------
CATEGORIES = ("strength", "hold", "stretch", "mobility")
LOGGING = ("weight_reps", "reps", "seconds")   # kg x reps; reps (weight optional, added on top); seconds
SIDES = ("both", "each", "alternating")
PATTERNS = ("squat", "hinge", "lunge", "push_horizontal", "push_vertical", "pull_horizontal", "pull_vertical",
            "carry", "core", "isolation", "")
LEVELS = ("beginner", "intermediate", "advanced")
# Equipment that takes a weight in kilograms (planning.LOADABLE without the bars you hang or dip on).
WEIGHTED = {"Barbell", "Trap bar", "Dumbbells", "Kettlebell", "Cable machine", "Smith machine", "EZ bar", "T-bar row",
            "Weight plate", "Medicine ball"}
HOLDS = {"plank", "side-plank", "isometric-neck-exercise-front-and-back", "isometric-neck-exercise-sides",
         "static-neck-flexion-extension", "static-neck-side-flexion", "stationary-abdominal-draw-in"}
DRILL_WORDS = ("circles", "smr", "rolling")  # mobility that is not a held stretch
SYMMETRIC_STRETCHES = {  # held with both sides at once; every other stretch is held per side
    "adductor-groin", "behind-head-chest-stretch", "cat-stretch", "chair-lower-back-stretch", "chair-upper-body-stretch",
    "chest-and-front-of-shoulder-stretch", "chest-stretch-on-stability-ball", "child-s-pose", "chin-to-chest-stretch",
    "groin-and-back-stretch", "hug-a-ball", "hug-knees-to-chest", "looking-at-ceiling",
    "middle-back-stretch", "overhead-stretch", "seated-overhead-stretch", "spinal-stretch", "standing-biceps-stretch",
    "standing-pelvic-tilt", "standing-toe-touches", "the-straddle", "upper-back-leg-grab", "upper-back-stretch",
    "upward-stretch", "lower-back-smr", "rhomboids-smr", "seated-calf-stretch", "neck-smr", "arm-circles",
    "elbow-circles", "shoulder-circles", "wrist-circles", "pelvic-tilt-into-bridge", "lower-back-curl", "inchworm",
    "frog-hops", "sit-squats", "shoulder-raise", "dynamic-back-stretch", "dynamic-chest-stretch", "elbows-back",
    "toe-touchers", "stomach-vacuum", "one-half-locust", "superman",
}
EACH_WORDS = ("one-arm", "one-leg", "single-arm", "single-leg", "one-armed", "one-legged", "concentration", "side-plank",
              "split-squat", "step-up", "kickback", "windmill")
ALTERNATING_WORDS = ("alternating", "lunge", "dead-bug", "mountain", "bike")
PATTERN_RULES = [  # first match wins; checked against the slug of a strength exercise
    ("carry", ("farmer",)),
    ("pull_vertical", ("pull-up", "pullup", "chin-up", "chin-ups", "pulldown", "pull-down", "lat-pull")),
    ("lunge", ("lunge", "split-squat", "step-up")),
    ("squat", ("squat", "leg-press", "hack")),
    ("hinge", ("dead-lift", "deadlift", "good-morning", "hip-thrust", "glute-bridge", "bridging", "bridge",
               "pull-through", "swing", "hyperextension", "back-extension", "glute-ham", "supermans")),
    ("pull_horizontal", ("row", "face-pull", "rear-deltoid-row")),
    ("push_vertical", ("shoulder-press", "military-press")),
    ("push_horizontal", ("bench-press", "chest-press", "push-up", "pushup", "floor-press", "dips", "neck-press",
                         "jm-press")),
]
NOT_ROWS = ("upright",)
CORE = {"abdominals", "obliques"}


def _pattern(r: dict) -> str:
    if r["kind"] != "strength":
        return ""
    slug = r["slug"]
    for pattern, words in PATTERN_RULES:
        if any(w in slug for w in words):
            if pattern == "pull_horizontal" and any(w in slug for w in NOT_ROWS):
                continue
            if pattern == "push_horizontal" and "triceps" in slug and "dips" not in slug:
                continue
            return pattern
    if r["primary"] and r["primary"][0] in CORE:
        return "core"
    return "isolation"


def _category(r: dict) -> str:
    if r["kind"] == "strength":
        return "hold" if r["slug"] in HOLDS else "strength"
    return "mobility" if any(w in r["slug"] or w in r["name"].lower() for w in DRILL_WORDS) else "stretch"


def _logging(r: dict, category: str) -> str:
    if category in ("hold", "stretch"):
        return "seconds"
    if category == "mobility":
        return "seconds" if "smr" in r["slug"] else "reps"
    weighted = r["equipment"] in WEIGHTED or r["equipment"].endswith(" machine")
    return "weight_reps" if weighted else "reps"


def _sides(r: dict, category: str) -> str:
    slug = r["slug"]
    if category in ("stretch", "mobility"):
        return "both" if slug in SYMMETRIC_STRETCHES else "each"
    if any(w in slug for w in ALTERNATING_WORDS):
        return "alternating"
    if any(w in slug for w in EACH_WORDS):
        return "each"
    return "both"


def _level(r: dict, pattern: str) -> str:
    free = r["equipment"] in ("Barbell", "Trap bar", "Kettlebell")
    if pattern in ("squat", "hinge", "lunge", "push_vertical", "push_horizontal", "pull_horizontal") and free:
        return "intermediate"
    if pattern == "pull_vertical" and not r["equipment"].endswith("machine") and r["equipment"] != "Cable machine":
        return "intermediate"
    if "dips" in r["slug"] and r["slug"] != "bench-dips":
        return "intermediate"
    return "beginner"


def _defaults(category: str, logging: str, pattern: str) -> dict:
    if category == "hold" or logging == "seconds" and category == "strength":
        return {"sets": 3, "seconds": 30, "rest": 45}
    if category == "stretch" and logging == "seconds":
        return {"sets": 2, "seconds": 30, "rest": 0}
    if category in ("stretch", "mobility"):
        return {"sets": 1, "seconds": 60, "rest": 0} if logging == "seconds" else {"sets": 2, "reps": [8, 12], "rest": 0}
    if pattern in ("squat", "hinge", "lunge", "push_horizontal", "push_vertical", "pull_horizontal", "pull_vertical"):
        return {"sets": 3, "reps": [6, 10], "rest": 120}
    if pattern == "core":
        return {"sets": 3, "reps": [10, 15], "rest": 60}
    return {"sets": 3, "reps": [10, 15], "rest": 75}


def _alternatives(r: dict, rows: list[dict], limit: int = 4) -> list[str]:
    """Other entries for the same job: same kind and category, same main muscle and (for strength) the same
    movement pattern. The same family comes first, then one per piece of equipment, entries with a video first."""
    main = (r["primary"] or [None])[0]
    pool = [o for o in rows if o is not r and not o.get("hidden") and o["kind"] == r["kind"]
            and (_related(o, r) or o["category"] == r["category"] and (o["primary"] or [None])[0] == main
                 and (r["kind"] != "strength" or o["pattern"] == r["pattern"]))]
    pool.sort(key=lambda o: (not _related(o, r), o["logging"] != r["logging"], not o.get("video"),
                             o["level"] != "beginner", o["slug"]))
    seen, again = {r["equipment"]}, set()  # different equipment first, so a taken machine has a real alternative
    for o in pool:
        if o["equipment"] in seen:
            again.add(o["slug"])
        seen.add(o["equipment"])
    pool.sort(key=lambda o: (not _related(o, r), o["logging"] != r["logging"], o["slug"] in again))
    return [o["slug"] for o in pool[:limit]]


def _related(a: dict, b: dict) -> bool:
    return bool(a["family"]) and a["family"] == b["family"]


def apply_details(rows: list[dict]) -> int:
    """Give every entry its details: rules first, then the hand corrections of exercise-details.json.
    Returns how many entries are hidden."""
    fixes = json.loads(DETAILS.read_text(encoding="utf-8"))
    by_slug = {r["slug"]: r for r in rows}
    for name in ("hidden", "names", "exercises"):
        unknown = sorted(set(fixes[name]) - set(by_slug))
        assert not unknown, f"exercise-details.json {name}: no exercise {unknown}"
    family = {}
    for name, slugs in fixes["families"].items():
        for slug in slugs:
            assert slug in by_slug and slug not in family and slug not in fixes["hidden"], f"family {name}: {slug}"
            family[slug] = name
    videos_file = ROOT / "data" / "seed" / "exercise_videos.json"
    with_video = {s for v in json.loads(videos_file.read_text(encoding="utf-8"))["videos"].values() for s in v["slugs"]} \
        if videos_file.exists() else set()
    for r in rows:
        fix = fixes["exercises"].get(r["slug"], {})
        if "kind" in fix:
            r["kind"] = fix["kind"]
        if "equipment" in fix:
            r["equipment"] = fix["equipment"]
            r["gear"] = [fix["equipment"], *[g for g in r["gear"] if g != fix["equipment"]]] if fix["equipment"] else r["gear"]
        r["name"] = fixes["names"].get(r["slug"], r["name"])
        r["category"] = fix.get("category") or _category(r)
        r["logging"] = fix.get("logging") or _logging(r, r["category"])
        r["sides"] = fix.get("sides") or _sides(r, r["category"])
        r["pattern"] = fix["pattern"] if "pattern" in fix else _pattern(r)
        r["level"] = fix.get("level") or _level(r, r["pattern"])
        r["defaults"] = fix.get("defaults") or _defaults(r["category"], r["logging"], r["pattern"])
        r["hidden"] = r["slug"] in fixes["hidden"]
        r["family"] = family.get(r["slug"], "")
        r["video"] = r["slug"] in with_video  # build-time only, for ordering the alternatives
        assert r["category"] in CATEGORIES and r["logging"] in LOGGING and r["sides"] in SIDES, r["slug"]
        assert r["pattern"] in PATTERNS and r["level"] in LEVELS, r["slug"]
        assert (r["kind"] == "mobility") == (r["category"] in ("stretch", "mobility")), r["slug"]
    for r in rows:
        fix = fixes["exercises"].get(r["slug"], {})
        r["alternatives"] = fix.get("alternatives") or ([] if r["hidden"] else _alternatives(r, rows))
        assert all(a in by_slug for a in r["alternatives"]), r["slug"]
    for r in rows:
        del r["video"]
    return sum(r["hidden"] for r in rows)


def main() -> None:
    target = ROOT / "data" / "seed" / "exercises.json"
    if sys.argv[1:] == ["--muscles-only"]:
        rows = json.loads(target.read_text(encoding="utf-8"))
        print(f"{apply_muscle_overrides(rows)} muscle lists corrected -> {target}")
        target.write_text(json.dumps(rows, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
        return
    if sys.argv[1:] == ["--details-only"]:
        rows = with_extras(json.loads(target.read_text(encoding="utf-8")))
        print(f"details applied, {apply_details(rows)} entries hidden -> {target}")
        target.write_text(json.dumps(rows, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
        return
    ek_src, fe_src = Path(sys.argv[1]), Path(sys.argv[2])
    out_dir = ROOT / "frontend" / "assets" / "everkinetic"
    for old in list(out_dir.glob("*.png")) + list(out_dir.glob("*.svg")):
        old.unlink()
    rows = everkinetic(ek_src, out_dir)
    slugs = [r["slug"] for r in rows]
    assert len(slugs) == len(set(slugs)), "duplicate Everkinetic slugs"
    rows += free_exercise_db(fe_src, set(slugs))
    rows = with_extras(rows)
    apply_muscle_overrides(rows)
    apply_details(rows)
    target.write_text(json.dumps(rows, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    kinds = {k: sum(r["kind"] == k for r in rows) for k in ("strength", "mobility")}
    print(f"{len(rows)} exercises ({kinds}), {sum(bool(r['everkinetic']) for r in rows)} with drawings -> {target}")


if __name__ == "__main__":
    main()
