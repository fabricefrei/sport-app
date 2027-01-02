"""The sample plans: well-founded plans for common situations, each a frame (sensible ranges) with an example week,
agreed with the owner on 2026-12-23. The coach builds on them and may leave a frame when it says why; without the
coach the user reads them and starts one as the own program (no AI).

The file data/seed/sample_plans.json is the truth and is written to be edited by hand; `load` turns its short texts
into the shapes a program uses. Nothing here is a check on what the coach plans: a frame is advice, not a rule.
"""
from __future__ import annotations

import datetime as dt
import itertools
import json
import re
from functools import lru_cache
from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.ai.planner import ToolRejected
from app.models import Exercise, User
from app.services import clock, fmt, recommendation, supersets
from app.services import profile as profile_svc
from app.services.library import LIBRARY_FILE, swap_options

FILE = LIBRARY_FILE.with_name("sample_plans.json")
DAYS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"]
SPORT_NAMES = {"run": "Run", "ride": "Ride", "swim": "Swim", "row": "Row", "walk": "Walk", "hike": "Hike"}
EXERCISE = re.compile(r"^(?P<id>[a-z0-9-]+) (?P<sets>\d+)x(?P<dose>\d+)(?P<hold>s?) (?P<rest>\+|\d+)(?: / (?P<alt>.+))?$")
STEP = re.compile(r"(?:(\d+)x\((\d+)z(\d) (\d+)z(\d)\))|(?:(\d+)z(\d))")
FEEL = {1: "very easy", 2: "easy, you can still talk", 3: "steady, short sentences only", 4: "hard, single words only",
        5: "very hard, no talking"}
# Why an exercise is in a plan, by its movement: the same words for every plan.
WHY = {"squat": "Strong thighs and glutes", "hinge": "Back of the legs, glutes and lower back",
       "lunge": "One leg at a time, so both get equally strong", "push_horizontal": "Chest, shoulders and back of the arms",
       "push_vertical": "Shoulders, for everything overhead", "pull_horizontal": "Upper back, the balance to pushing",
       "pull_vertical": "Back and arms, pulling from above", "core": "A firm trunk for all other exercises",
       "carry": "Grip and trunk"}


# ---- the file ---------------------------------------------------------------------------------------------
def parse_exercise(text: str) -> dict[str, Any]:
    """'leg-press 4x8 120 / barbell-squat goblet-squat'; '30s' is a hold, '+' takes turns with the next exercise."""
    m = EXERCISE.match(text)
    if m is None:
        raise ValueError(f"sample_plans.json: cannot read the exercise {text!r}")
    n = int(m["dose"])
    return {"exercise": m["id"], "sets": int(m["sets"]), **({"hold_seconds": n} if m["hold"] else {"reps": n}),
            "rest": None if m["rest"] == "+" else int(m["rest"]), "pair": m["rest"] == "+",
            "alternatives": (m["alt"] or "").split()}


def parse_steps(text: str, target: str = "", walk_run: bool = False) -> list[dict[str, Any]]:
    """'12z2 4x(4z5 3z1) 10z1': minutes and zone; the first is the warm-up, the last the cool-down."""
    if STEP.sub("", text).strip():
        raise ValueError(f"sample_plans.json: cannot read the steps {text!r}")
    out: list[dict[str, Any]] = []

    def add(kind: str, zone: int, minutes: int, label: str, goal: str = "") -> None:
        out.append({"kind": kind, "zone": zone, "minutes": minutes, "label": label, "target": goal or FEEL[zone]})

    for m in STEP.finditer(text):
        if m[1]:
            for i in range(int(m[1])):
                add("work", int(m[3]), int(m[2]), "Run" if walk_run else f"Interval {i + 1}", target)
                add("recover", int(m[5]), int(m[4]), "Walk" if walk_run else "Easy between")
        else:
            zone, minutes = int(m[7]), int(m[6])
            if walk_run:
                add("work" if zone > 1 else "recover", zone, minutes, "Run" if zone > 1 else "Walk")
            else:
                add("work", zone, minutes, "Steady" if zone > 1 else "Easy between")
    out[0] |= {"kind": "warmup", "label": "Walk briskly" if walk_run else "Warm-up"}
    out[-1] |= {"kind": "cooldown", "label": "Walk briskly" if walk_run else "Cool-down"}
    return out


@lru_cache(maxsize=1)
def load() -> dict[str, Any]:
    data = json.loads(FILE.read_text(encoding="utf-8"))
    for p in data["plans"]:
        for stage in (st for v in p["variants"] for st in v["stages"]):
            for s in stage["sessions"]:
                if p["kind"] == "strength":
                    s["exercises"] = [parse_exercise(x) for x in s["exercises"]]
                else:
                    s["steps"] = parse_steps(s["steps"], s.get("target", ""), bool(p.get("walk_run")))
                    s["minutes"] = sum(st["minutes"] for st in s["steps"])
    return data


def plans() -> list[dict[str, Any]]:
    return load()["plans"]


def find(plan_id: str) -> dict[str, Any]:
    p = next((p for p in plans() if p["id"] == plan_id), None)
    if p is None:
        raise ToolRejected(f"Unknown sample plan {plan_id!r}. Available: {', '.join(p['id'] for p in plans())}")
    return p


def variant_of(p: dict[str, Any], variant: str = "") -> dict[str, Any]:
    v = next((v for v in p["variants"] if v["id"] == variant), None)
    if v is None and variant:
        raise ToolRejected(f"{p['id']} has no variant {variant!r}: {', '.join(v['id'] for v in p['variants'])}")
    return v or p["variants"][0]


def stage_at(v: dict[str, Any], week: int) -> dict[str, Any]:
    return [st for st in v["stages"] if st["from_week"] <= week][-1]


def _range(r: list[int]) -> str:
    return str(r[0]) if r[0] == r[1] else f"{r[0]}–{r[1]}"


def week_minutes(v: dict[str, Any], stage: dict[str, Any]) -> int:
    return sum(s["minutes"] for s in stage["sessions"]) * (v["per_week"][0] if v.get("repeat") else 1)


def dose(p: dict[str, Any]) -> str:
    """'2 × 50 min': how often and how long one is, rounded to 5 minutes; over all variants how often."""
    often = [min(v["per_week"][0] for v in p["variants"]), max(v["per_week"][1] for v in p["variants"])]
    v = p["variants"][0]
    sessions = stage_at(v, 1)["sessions"]
    return f"{_range(often)} × {round(sum(s['minutes'] for s in sessions) / len(sessions) / 5) * 5} min"


def _with_marks(rows: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """An exercise marked '+' and the one after it are a superset (unless that one is left out for its equipment)."""
    out = [dict(x) for x in rows]
    n = 0
    for a, b in itertools.pairwise(out):
        if a["pair"] and b.get("place", 1) - a.get("place", 0) == 1:
            n += "superset" not in a
            a["superset"] = b["superset"] = a.get("superset", n)
    return out


# ---- from a plan to a program's workouts -------------------------------------------------------------------
def _why(e: Exercise | None, x: dict[str, Any]) -> str:
    text = WHY.get(e.pattern, "") if e is not None else ""
    if not text:
        text = f"Works the {e.primary_muscles[0]}" if e is not None and e.primary_muscles else "Part of the plan"
    if x["exercise"] in ("one-leg-stand", "heel-to-toe-walk"):
        text = "Balance, first while you are fresh"
    return text


def workouts(db: Session, p: dict[str, Any], variant: str, days: list[str], sport: str = "",
             missing: set[str] | frozenset[str] = frozenset()) -> list[tuple[int, list[dict[str, Any]]]]:
    """The plan as a program needs it: [(from which week, the workouts of a week)], on these weekdays. An exercise
    whose equipment the gym lacks is swapped: the plan's own alternatives first, then the closest in the library."""
    v = variant_of(p, variant)
    lo, hi = v["per_week"]
    days = sorted(set(days), key=DAYS.index)
    if not lo <= len(days) <= hi:
        raise ToolRejected(f"{p['id']}: choose {_range(v['per_week'])} {'day' if v['per_week'] == [1, 1] else 'days'}, not {len(days)}.")
    sports = p.get("sports") or []
    if sports and sport and sport not in sports:
        raise ToolRejected(f"{p['id']} is for {', '.join(sports)}, not {sport}.")
    lib = {e.slug: e for e in db.scalars(select(Exercise).where(Exercise.owner_id.is_(None)))}

    def available(x: dict[str, Any], taken: set[str]) -> str:
        for slug in [x["exercise"], *x["alternatives"]]:
            e = lib.get(slug)
            if e is not None and slug not in taken and (not e.equipment or e.equipment not in missing):
                return slug
        e = lib.get(x["exercise"])
        return next((o.slug for o in swap_options(db, e, set(missing), taken=taken, limit=1)), "") if e else ""

    def gym(s: dict[str, Any]) -> list[dict[str, Any]]:
        taken: set[str] = set()
        rows: list[dict[str, Any]] = []
        for i, x in enumerate(s["exercises"]):
            slug = available(x, taken | {y["exercise"] for y in s["exercises"][i + 1:]})
            if slug:
                taken.add(slug)
                rows.append({**x, "exercise": slug, "place": i})
        rows = _with_marks(rows)
        out = []
        for x in rows:
            e = lib[x["exercise"]]
            dose_ = {"reps": x.get("reps") or 10}
            if e.logging == "seconds":
                dose_ = {"hold_seconds": x.get("hold_seconds") or 30}
            out.append({"exercise": e.slug, "sets": x["sets"], **dose_, "why": _why(e, x)[:200],
                        **supersets.mark(x)})
        return supersets.tidy(out)

    def workout(s: dict[str, Any], day: str) -> dict[str, Any]:
        base = {"day": day, "kind": p["kind"], "title": s["title"], "minutes": s["minutes"], "summary": ""}
        if p["kind"] == "strength":
            return {**base, "exercises": gym(s)}
        return {**base, "sport": sport or sports[0], "steps": s["steps"]}

    out = []
    for stage in v["stages"]:
        if v.get("repeat"):
            week = [workout(stage["sessions"][0], d) for d in days]
        else:
            week = [workout(s, days[min(s.get("slot", i), len(days) - 1)]) for i, s in enumerate(stage["sessions"])]
        out.append((stage["from_week"], week))
    return out


def pick_days(p: dict[str, Any], v: dict[str, Any], free: set[int], busy: dict[int, str], n: int | None = None) -> list[int]:
    """Weekdays (0 = Monday) for a plan: days the user trains, spread out, away from hard work that stays
    (`busy`: weekday -> 'hard', 'strength' or 'easy'), the long one on the weekend."""
    n = n or v["per_week"][0]
    split = p["kind"] == "strength" and n >= 4  # upper and lower body may follow each other

    hard_slots = {x.get("slot", i) for i, x in enumerate(v["stages"][0]["sessions"]) if _is_hard(x)}

    def score(days: tuple[int, ...]) -> float:
        s = -3.0 * sum(1 for i in hard_slots if busy.get(days[i]) == "strength")  # intervals and heavy legs apart
        for d in days:
            s -= 6 * (d not in free) + {"hard": 4, "strength": 1, "easy": 1}.get(busy.get(d, ""), 0)
            if p["kind"] == "strength" and (busy.get(d + 1) == "hard" or busy.get(d - 1) == "hard"):
                s -= 1  # heavy legs next to a hard endurance day
        gaps = [(b - a) for a, b in itertools.pairwise(days)] + ([days[0] + 7 - days[-1]] if n > 1 else [])
        if split:  # upper, lower, upper, lower: the same half again after two days at the earliest
            s -= 4 * sum(1 for a, b in zip(days, days[2:] + tuple(d + 7 for d in days[:2]), strict=True) if b - a < 3)
        s -= sum(0.5 if split else 3 for g in gaps if g == 1) + (max(gaps) - min(gaps)) * 0.4 if gaps else 0
        if p.get("long_last"):
            s += 3 * (days[-1] >= 5)
        elif days[-1] == 6:
            s -= 0.5
        return s - days[0] * 0.01

    return list(max(itertools.combinations(range(7), n), key=score))


# ---- reading: the screens and the coach ----------------------------------------------------------------------
def swiss_texts(p: dict[str, Any]) -> tuple[str, list[str]]:
    """How far the plan alone goes toward the Swiss recommendation: the short value and the sentences."""
    v = p["variants"][0]
    if p["kind"] == "strength":
        if p.get("addon"):
            return "", ["Alone it does not cover strength on two days a week: legs, chest and back are missing."]
        lo, hi = min(x["per_week"][0] for x in p["variants"]), max(x["per_week"][1] for x in p["variants"])
        lines = ["Strength on two or more days a week: " + ("reached." if lo >= 2 else "half of it. Ten minutes of squats, "
                                                            "push-ups and planks at home on a second day are a good start.")]
        if p.get("balance"):
            lines.append("From 65 also balance on two or more days: reached.")
        lines.append(f"Still open: {recommendation.TARGET} minutes of moderate endurance a week, or half of that hard.")
        return ("Strength ✓" if lo >= 2 or hi >= 2 else "Strength half"), lines
    stages = v["stages"][:-1] if p.get("taper") else v["stages"]
    counted = [recommendation.minutes([{"kind": "endurance", "steps": s["steps"]} for s in st["sessions"]])
               * (v["per_week"][0] if v.get("repeat") else 1) for st in stages]
    best, first = max(counted), counted[0]
    span = f"{first}" if first == best else f"{min(counted)} to {best}"
    lines = [f"This plan counts as {span} minutes a week. The recommendation is 150 to 300. Zone 2 and 3 count once, "
             "zone 4 and 5 twice, very easy minutes do not count."]
    if best < recommendation.TARGET:
        lines.append(f"Still open: about {recommendation.TARGET - best} minutes, for example brisk walking or the way to work.")
    lines.append("Strength on two days a week comes on top.")
    return ("Endurance ✓" if best >= recommendation.TARGET else f"{round(100 * best / recommendation.TARGET)} %"), lines


def _frame_lines(p: dict[str, Any]) -> list[str]:
    f = p["frame"]
    if p["kind"] == "strength":
        muscles = "; ".join(f"{k} {_range(r)}" for k, r in f["sets"].items() if r[1])
        return [f"{_range(f['per_week'])} × a week, {_range(f['minutes'])} min, {_range(f['reps'])} reps.",
                f"Sets a week: {muscles}."]
    lines = [f"{_range(f['sessions'])} × a week, {_range(f['week'])} min a week, the longest {_range(f['longest'])} min."]
    lines.append(f"Hard minutes a week: {_range(f['hard'])}. At least {f['easy']} % easy." if f["hard"][1] else "All easy: you can still talk.")
    return lines


def index() -> list[dict[str, Any]]:
    return [{"id": p["id"], "kind": p["kind"], "name": p["name"], "dose": dose(p)} for p in plans()]


def _item(x: dict[str, Any], names: dict[str, str]) -> dict[str, Any]:
    amount = f"{x['hold_seconds']} s" if x.get("hold_seconds") else str(x["reps"])
    return {"exercise": x["exercise"], "name": names.get(x["exercise"], x["exercise"]), "dose": f"{x['sets']} × {amount}",
            **({"sets": x["sets"]} | supersets.mark(x) if x.get("superset") else {})}


def step_items(steps: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """The steps for reading: equal intervals in one line ('4 × 4 min, 3 min easy between')."""
    out: list[dict[str, Any]] = []
    i = 0
    while i < len(steps):
        a, b = steps[i], steps[i + 1] if i + 1 < len(steps) else None
        n = 1
        if a["kind"] == "work" and b is not None and b["kind"] == "recover":
            def same(k: int) -> bool:
                return k + 1 < len(steps) and all((steps[k + j]["kind"], steps[k + j]["zone"], steps[k + j]["minutes"])
                                                  == (steps[i + j]["kind"], steps[i + j]["zone"], steps[i + j]["minutes"]) for j in (0, 1))
            while same(i + 2 * n):
                n += 1
        if n > 1:
            word = "Run" if a["label"] == "Run" else "Hard" if a["zone"] >= 4 else "Faster"
            out.append({"name": f"{word} {n} × {a['minutes']} min", "dose": f"Z{a['zone']}, {b['minutes']} min "
                        + ("walk" if b["label"] == "Walk" else "easy") + " between"})
            i += 2 * n
        else:
            out.append({"name": a["label"], "dose": f"{a['minutes']} min · Z{a['zone']}"})
            i += 1
    return out


def stage_names(v: dict[str, Any], last: int) -> list[str]:
    starts = [st["from_week"] for st in v["stages"]] + [last + 1]
    return [f"Week {a}" if b - a <= 1 else f"Weeks {a}–{b - 1}" for a, b in itertools.pairwise(starts)]


def view(db: Session, user: User, plan_id: str) -> dict[str, Any]:
    """GET /api/sample-plans/{id}: one plan as its screen shows it, with the choices for starting it."""
    p = find(plan_id)
    names = dict(db.execute(select(Exercise.slug, Exercise.name).where(Exercise.owner_id.is_(None))).all())
    sources = load()["sources"]
    value, swiss = swiss_texts(p)
    first = p["variants"][0]
    if p["kind"] == "strength":
        minutes = [s["minutes"] for s in first["stages"][0]["sessions"]]
        middle = {"value": f"{round(sum(minutes) / len(minutes) / 5) * 5} min", "label": "each"}
    else:
        weekly = [week_minutes(first, st) for st in first["stages"]]
        middle = {"value": f"{weekly[0]} min", "label": "a week" if len(weekly) == 1 else "in week 1"}
    often = [min(v["per_week"][0] for v in p["variants"]), max(v["per_week"][1] for v in p["variants"])]

    def text(title: str, *lines: str, value: str = "") -> dict[str, Any]:
        return {"title": title, "value": value, "lines": [{"text": line} for line in lines if line]}

    return {
        "id": p["id"], "kind": p["kind"], "name": p["name"], "who": p["who"],
        "facts": [{"value": f"{_range(often)} ×", "label": "a week"}, middle, {"value": str(p["weeks"]["value"]), "label": "weeks"}],
        "variants": [{"id": v["id"], "name": v["name"], "stages": [
            {"name": name, "days": [
                {"title": s["title"], "value": fmt.hours_minutes(s["minutes"]).replace(" h 0 min", " h"),
                 "items": [_item(x, names) for x in _with_marks(s["exercises"])] if p["kind"] == "strength" else step_items(s["steps"])}
                for s in st["sessions"]]}
            for name, st in zip(stage_names(v, p["weeks"]["value"]), v["stages"], strict=True)]} for v in p["variants"]],
        "texts": [text("Why this way", p["why"]), text("What you get", p["gives"]), text("Not for you if", p["not_for"]),
                  text("Watch out for", p["watch"]), text("With less time", p["short"]), text("What comes next", p["next"]),
                  text("How much is sensible", *_frame_lines(p)), text("Swiss recommendation", *swiss, value=value),
                  {"title": "Sources", "value": str(len(p["sources"])), "lines": [{"text": p["evidence"]}, *(sources[s] for s in p["sources"])]}],
        "start": start_choices(db, user, p),
    }


def start_choices(db: Session, user: User, p: dict[str, Any]) -> dict[str, Any]:
    """What the start window offers: the days it suggests per variant, weeks, sports, and what may stay."""
    from app.services import programs

    current = programs.active(db, user)
    kept = _kept(current, p["kind"]) if current else []
    other = "endurance" if p["kind"] == "strength" else "strength"
    free, busy = _free_and_busy(db, user, kept)
    return {"days": {v["id"]: pick_days(p, v, free, busy) for v in p["variants"]},
            "perWeek": {v["id"]: v["per_week"] for v in p["variants"]}, "weeks": p["weeks"],
            "sports": [{"id": s, "name": SPORT_NAMES[s]} for s in p.get("sports", [])],
            "keep": "" if current is None or not (kept or p.get("addon")) else "Keep my program" if p.get("addon") else f"Keep {other}"}


# ---- starting one without the coach -----------------------------------------------------------------------------
def _kept(program: Any, kind: str) -> list[dict[str, Any]]:
    """The workouts of the program there is that are of another kind: they can stay next to the new plan."""
    from app.services import programs
    return [w for w in programs.week_workouts(program.data, programs.week_number(program, clock.today())) if w["kind"] != kind]


def _as_now(w: dict[str, Any]) -> dict[str, Any]:
    """A workout of an older program, with holds as long as the app asks for today (5 seconds at least)."""
    rows = [{**x, "hold_seconds": max(5, x["hold_seconds"])} if x.get("hold_seconds") else x for x in w.get("exercises") or []]
    return {**w, "exercises": rows} if rows else w


def _is_hard(w: dict[str, Any]) -> bool:
    return any(st["zone"] >= 4 for st in w.get("steps") or [])


def _free_and_busy(db: Session, user: User, kept: list[dict[str, Any]]) -> tuple[set[int], dict[int, str]]:
    prof = profile_svc.get_profile(db, user)
    avail = (prof.availability if prof else {}) or {}
    free = {i for i, d in enumerate(fmt.WEEKDAYS) if avail.get(d, {}).get("on")} or set(range(7))
    busy: dict[int, str] = {}
    for w in kept:
        if w["kind"] != "mobility":
            i = DAYS.index(w["day"])
            kind = "hard" if _is_hard(w) else "strength" if w["kind"] == "strength" else "easy"
            busy[i] = max(kind, busy.get(i, "easy"), key=["easy", "strength", "hard"].index)
    for a in profile_svc.own_activities(db, user):
        for d in (a.schedule or {}).get("days", []) if (a.schedule or {}).get("type") == "weekly" else []:
            i = fmt.WEEKDAYS.index(d)
            busy[i] = "hard" if a.intensity == "hard" else busy.get(i, "easy")
    return free, busy


def start(db: Session, user: User, plan_id: str, body: Any, today: dt.date | None = None) -> Any:
    """Make the plan the user's program and plan its weeks, without an AI call. With `keep` the workouts of another
    kind in the program there is stay, with their later stages; an add-on (neck, upper back, core) keeps everything."""
    from app.ai.tools import ToolArgumentError, validate_args
    from app.services import planning, programs

    today = today or clock.today()
    p = find(plan_id)
    _, missing = planning._missing_equipment(db, user)
    built = workouts(db, p, body.variant, [DAYS[d] for d in body.days], body.sport, missing)
    old = programs.active(db, user) if body.keep else None
    goals = [{"goal": p["goal"]}]
    timelines = [built]
    if old is not None:
        now = programs.week_number(old, programs.start_monday(today))  # its week when the new program starts
        weeks = [1, *(n - now + 1 for n in programs.change_weeks(old.data) if n > now)]
        timelines.append([(w, [_as_now(x) for x in programs.week_workouts(old.data, w + now - 1)
                               if (x["kind"] != p["kind"] or p.get("addon")) and (x.get("exercises") or x.get("steps"))])
                          for w in weeks])
        goals += [{k: g[k] for k in ("goal", "measure", "track", "exercise", "start", "target") if k in g}
                  for g in old.data.get("goals", []) if g.get("goal") != p["goal"]]
    base, stages = merge(timelines, body.weeks)
    kinds = [w["kind"] for w in base]
    split = ", ".join(f"{kinds.count(k)} {word}" for k, word in programs.KIND_WORDS.items() if k in kinds)
    try:
        args = validate_args("propose_program", {
            "name": p["name"], "weeks": body.weeks, "summary": f"{p['who']} {p['gives']}"[:400], "goals": goals[:4],
            "split": split[:60], "split_reason": p["why"][:400], "progression": f"{p['watch']} Next: {p['next']}"[:400],
            "ramp_up": bool(p.get("ramp_up")), "rest_days_per_week": None, "workouts": base, "stages": stages,
            "plans": [p["id"]], "confirm": True})
    except ToolArgumentError as err:
        raise ToolRejected(str(err).split("\n", 1)[-1]) from err
    data = {"workouts": base, "stages": stages}
    for n in programs.change_weeks(data):
        week = programs.week_workouts(data, n)
        if full := next((d for d in DAYS if sum(1 for w in week if w["day"] == d) > 3), None):
            raise ToolRejected(f"{fmt.WEEKDAYS[DAYS.index(full)]} would have more than 3 workouts. Choose another day.")
    program = programs.save(db, user, args, today)
    program.data = {**program.data, "by_you": True}
    db.commit()
    return program


def merge(timelines: list[list[tuple[int, list[dict[str, Any]]]]], weeks: int = 52) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    """Several plans side by side as one program: the first week, and for every later week in which one of them
    changes a stage with the workouts of that kind (`programs.week_workouts`)."""
    def at(t: list[tuple[int, list[dict[str, Any]]]], week: int) -> list[dict[str, Any]]:
        return [ws for start_, ws in t if start_ <= week][-1]

    def week(n: int) -> list[dict[str, Any]]:
        return sorted([w for t in timelines for w in at(t, n)], key=lambda w: DAYS.index(w["day"]))

    base, stages = week(1), []
    before = base
    for n in sorted({n for t in timelines for n, _ in t if 1 < n <= weeks}):
        now = week(n)
        for kind in ("strength", "endurance", "mobility"):
            of_kind = [w for w in now if w["kind"] == kind]
            if of_kind != [w for w in before if w["kind"] == kind]:
                stages.append({"from_week": n, "kind": kind, "workouts": of_kind})
        before = now
    return base, stages


# ---- for the coach ---------------------------------------------------------------------------------------------
def coach_index() -> list[dict[str, Any]]:
    """Every plan in one line, to choose from (tool get_sample_plans without ids, approach and program requests)."""
    return [{"id": p["id"], "kind": p["kind"], "name": p["name"], "dose": dose(p), "for": p["who"], "not_for": p["not_for"],
             **({"next_to_another_plan": True} if p.get("addon") else {})} for p in plans()]


def coach_view(plan_id: str, lacking: frozenset[str] = frozenset()) -> dict[str, Any]:
    """One plan in full: the frame, the reasons and the example weeks in the file's short form. An exercise the gym
    has no equipment for (`lacking`, ids) is shown as its first alternative, or left out."""
    p = find(plan_id)

    def session(s: dict[str, Any]) -> dict[str, Any]:
        if p["kind"] == "strength":
            rows = [(next((i for i in [x["exercise"], *x["alternatives"]] if i not in lacking), ""), x) for x in s["exercises"]]
            return {"title": s["title"], "minutes": s["minutes"], "exercises": [
                f"{slug} {x['sets']} x " + (f"{x['hold_seconds']} s" if x.get("hold_seconds") else str(x["reps"]))
                + (" (superset with the next)" if x["pair"] else "") for slug, x in rows if slug]}
        return {"title": s["title"], "minutes": s["minutes"],
                "steps": "; ".join(f"{i['name']} ({i['dose']})" for i in step_items(s["steps"]))}

    return {"id": p["id"], "kind": p["kind"], "name": p["name"], "for": p["who"], "not_for": p["not_for"], "why": p["why"],
            "gives": p["gives"], "watch": p["watch"], "with_less_time": p["short"], "next": p["next"], "evidence": p["evidence"],
            "frame": p["frame"], "weeks": p["weeks"], "swiss_recommendation": " ".join(swiss_texts(p)[1]),
            **({"sports": p["sports"]} if p.get("sports") else {}),
            "variants": [{"id": v["id"], "name": v["name"], "days_a_week": v["per_week"],
                          **({"same_workout_each_day": True} if v.get("repeat") else {}),
                          "stages": [{"from_week": st["from_week"], "workouts": [session(s) for s in st["sessions"]]}
                                     for st in v["stages"]]} for v in p["variants"]]}
