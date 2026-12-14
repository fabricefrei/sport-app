"""Build the exercise library seed from two open data sets (run by hand when the sources change).

    python3 scripts/build_exercise_library.py <everkinetic checkout> <free-exercise-db checkout>

    python3 scripts/build_exercise_library.py --muscles-only   # re-apply the muscle corrections only

Writes data/seed/exercises.json and copies the Everkinetic drawings to frontend/assets/everkinetic/.
The muscle lists of common lifts are then corrected from data/seed/muscle-overrides.json (hand-checked:
Everkinetic allows one main muscle, so a barbell squat came in without the glutes).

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
MUSCLES = {"abdominals", "abductors", "adductors", "biceps", "calves", "chest", "forearms", "glutes", "hamstrings",
           "lats", "lower back", "middle back", "neck", "obliques", "quadriceps", "shoulders", "traps", "triceps"}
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


def main() -> None:
    target = ROOT / "data" / "seed" / "exercises.json"
    if sys.argv[1:] == ["--muscles-only"]:
        rows = json.loads(target.read_text(encoding="utf-8"))
        print(f"{apply_muscle_overrides(rows)} muscle lists corrected -> {target}")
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
    rows.sort(key=lambda r: r["slug"])
    apply_muscle_overrides(rows)
    target.write_text(json.dumps(rows, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    kinds = {k: sum(r["kind"] == k for r in rows) for k in ("strength", "mobility")}
    print(f"{len(rows)} exercises ({kinds}), {sum(bool(r['everkinetic']) for r in rows)} with drawings -> {target}")


if __name__ == "__main__":
    main()
