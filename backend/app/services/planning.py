"""Weekly planning: how a plan is checked and saved, and the background job that plans a week. A week is filled
from the user's program (services/programs.py) without an AI call; the AI is asked only for the program itself.

The AI proposes; this module decides what is saved. A plan is plain data in `planned_sessions`
(the same rows manual mode will write later), and nothing half-checked is ever stored.
"""
import datetime as dt
import difflib
import logging
from collections.abc import Callable
from types import SimpleNamespace
from typing import Any

from sqlalchemy import delete, func, or_, select
from sqlalchemy.orm import Session

from app.ai.planner import ToolRejected
from app.models import (
    Exercise, Gym, GymMissingEquipment, Job, PlannedSession, PlanWeek, Profile, SessionResult, SetLog, User,
)
from app.services import any_day, body_weight, clock, delete_planned, fmt, supersets
from app.services import coach_ai
from app.services import profile as profile_svc
from app.services.library import alternatives, muscle_text
from app.services.progress import MUSCLE_GROUPS

log = logging.getLogger(__name__)

# Equipment that takes a weight. Everything else (bodyweight, bands, balls) is planned without one.
LOADABLE = {"Barbell", "Trap bar", "Dumbbells", "Kettlebell", "Cable machine", "Smith machine", "EZ bar", "T-bar row",
            "Weight plate", "Medicine ball", "Dip bars", "Pull-up bar"}
ASSISTED = {"Dip bars", "Pull-up bar"}  # weight optional: bodyweight unless the user adds some
PLATE_OPTIONAL = {"Hyperextension bench", "Bench"}  # a plate can be held: an optional kg field, nothing planned
# Weekly sets per muscle group: a range that keeps what you have, and a higher one for groups in focus.
GROUPS = ["Core", "Neck", "Quads", "Hamstrings", "Glutes", "Upper back", "Chest", "Shoulders", "Arms"]
KEEP_RANGE = {"Neck": (2, 8), "Arms": (2, 8)}
FOCUS_RANGE = {"Neck": (6, 12), "Arms": (6, 12)}
DEFAULT_KEEP, DEFAULT_FOCUS = (4, 10), (8, 14)
SHORT = {"strength": "gym", "mobility": "stretch", "endurance": "cardio"}
LEGS = {"Quads", "Hamstrings", "Glutes"}  # "legs" means all three: a focus on one is a focus on the three
STRETCH_ON_OFF_DAY_MINUTES = 20  # a short stretch is fine on a day marked "off"
OVER_TIME_MINUTES = 15           # a day may run this much over the time the user gave
OVER_DATED_TIME_MINUTES = 5      # and this much over what they said for one date ("only 30 min on Thursday")
MAX_DAY_MINUTES = 240            # no day gets more than this, limit or not
JOB_TIMEOUT_MINUTES = 12


def takes_weight(e: Exercise) -> bool:
    return e.kind == "strength" and (e.equipment in LOADABLE or e.equipment.endswith(" machine"))


def load_kind(e: Exercise | None, x: dict[str, Any]) -> str:
    """What a planned exercise takes besides reps or seconds: "weight" (kg), "added" (kg on top of the body, such
    as pull-ups and dips) or "none" (a hold, a stretch, a crunch: no kg field at all)."""
    if "hold" in x or x.get("seconds") or e is None and x.get("bodyweight"):
        return "none"
    if e is None:
        return "weight"
    if e.equipment in ASSISTED or e.equipment in PLATE_OPTIONAL:
        return "added"
    if takes_weight(e):
        return "weight"
    # a weight given anyway (a plate on the back for push-ups) stays visible as weight added on top
    return "added" if x.get("weight") or any(st.get("weight") for st in x.get("per_set") or []) else "none"


def muscle_targets(focus: list[str]) -> list[dict[str, Any]]:
    focus = list(focus) + (sorted(LEGS) if LEGS & set(focus) else [])  # never quads without hamstrings
    out = []
    for g in GROUPS:
        lo, hi = (FOCUS_RANGE.get(g, DEFAULT_FOCUS) if g in focus else KEEP_RANGE.get(g, DEFAULT_KEEP))
        out.append({"label": g, "min": lo, "max": hi, **({"focus": True} if g in focus else {})})
    return out


# ---- what the plan is built from ---------------------------------------------------------------
def window(week_start: dt.date, today: dt.date) -> list[dt.date]:
    """The days of that week that can still be planned: from today (or Monday) to Sunday."""
    first = max(week_start, today)
    return [week_start + dt.timedelta(days=i) for i in range(7) if week_start + dt.timedelta(days=i) >= first]


def own_on(db: Session, user: User, day: dt.date) -> list[dict[str, Any]]:
    """The user's own activities on one day (weekly ones by weekday, single ones by date)."""
    out = []
    for a in profile_svc.own_activities(db, user):
        sch = a.schedule or {}
        if day.isoformat() in sch.get("skip", []):
            continue  # deleted for this date
        hit = (sch.get("type") == "once" and sch.get("date") == day.isoformat()) or (
            sch.get("type") == "weekly" and fmt.wd(day) in sch.get("days", []))
        if hit:
            out.append({"id": a.id, "title": a.title, "minutes": a.minutes, "intensity": a.intensity,
                        "loads": a.loads, "time": sch.get("time", "")})
    return out


def last_lifts(db: Session, user: User, weeks: int = 10) -> dict[str, dict[str, Any]]:
    """Per exercise: the sets of the most recent session it was logged in. This is all the 'history' a plan needs."""
    since = clock.at(clock.today() - dt.timedelta(weeks=weeks), 0)
    rows = db.scalars(select(SetLog).where(SetLog.user_id == user.id, SetLog.done_at >= since,
                                           SetLog.exercise_slug.is_not(None))
                      .order_by(SetLog.done_at.desc(), SetLog.set_number))
    out: dict[str, dict[str, Any]] = {}
    for g in rows:
        slot = out.setdefault(g.exercise_slug, {"session": g.session_id, "date": clock.local(g.done_at).date(), "sets": []})
        if slot["session"] == g.session_id:
            slot["sets"].append((g.set_number, g.weight or 0, g.reps or 0))
    for slot in out.values():
        slot["sets"] = [(w, r) for _, w, r in sorted(slot["sets"])]
        slot["top"] = max(w for w, _ in slot["sets"])
    return out


def last_text(sets: list[tuple[float, int]], added: bool = False) -> str:
    """'80 kg × 6, 6, 6, 5' when every set had the same weight, else '80 × 6, 82.5 × 5'.
    With `added` (pull-ups, dips) the weight is on top of body weight: '+10 kg × 6, 6', '+0 × 8, +5 × 6'."""
    if not sets:
        return ""
    plus = "+" if added else ""
    if len({w for w, _ in sets}) == 1:
        w = sets[0][0]
        reps = ", ".join(str(r) for _, r in sets)
        return f"{plus}{fmt.number(w)} kg × {reps}" if w else f"{reps} reps"
    return ", ".join(f"{plus}{fmt.number(w)} × {r}" for w, r in sets)


def _missing_equipment(db: Session, user: User) -> tuple[Gym | None, set[str]]:
    gym = db.scalar(select(Gym).where(Gym.user_id == user.id, Gym.active)) or db.scalar(
        select(Gym).where(Gym.user_id == user.id).order_by(Gym.id))
    if gym is None:
        return None, set()
    return gym, {m.item for m in db.scalars(select(GymMissingEquipment).where(
        GymMissingEquipment.user_id == user.id, GymMissingEquipment.gym_id == gym.id))}


def catalogue(db: Session, missing: set[str], user_id: int | None = None) -> str:
    """The library, compact: exercise ids grouped by main muscle, the equipment in brackets (none = bodyweight),
    without what the gym lacks. Ids are readable names, so the name column is left out: it halves the tokens.
    An id with a * has a video in the app (data/seed/exercise_videos.json); the coach prefers those."""
    groups: dict[tuple[str, str], list[str]] = {}
    # "sample": rows left by the old demo week or written by the test fixture, not real library entries
    own = (Exercise.owner_id == user_id) if user_id is not None else Exercise.owner_id.is_(None)
    for e in db.scalars(select(Exercise).where(Exercise.source != "sample", Exercise.hidden.is_(False),
                                               Exercise.owner_id.is_(None) | own).order_by(Exercise.slug)):
        if e.equipment in missing:
            continue
        muscle = (e.primary_muscles or ["other"])[0].lower()
        slug = f"{e.slug}*" if e.video else e.slug
        groups.setdefault((e.kind, muscle), []).append(f"{slug} ({e.equipment.lower()})" if e.equipment else slug)
    out = []
    for kind, title in (("strength", "STRENGTH, by main muscle: id (equipment; none = bodyweight); * = has a video"),
                        ("mobility", "MOBILITY AND STRETCHING, by main muscle")):
        out.append(title)
        out += [f"{m}: {', '.join(ids)}" for (k, m), ids in sorted(groups.items()) if k == kind]
        out.append("")
    return "\n".join(out).strip()


def _session_brief(s: PlannedSession) -> dict[str, Any]:
    out: dict[str, Any] = {"date": s.date.isoformat(), "kind": s.kind, "title": s.title, "minutes": s.minutes,
                           "status": s.status}
    if planned_on(s) != s.date and "rolled_from" not in (s.content or {}):
        out["planned_for"] = planned_on(s).isoformat()  # moved by the user, or done earlier or later than planned
    if s.sport:
        out["sport"] = s.sport
    if s.content.get("exercises"):
        out["exercises"] = [{"exercise": x["id"], "sets": x.get("sets"),
                             **({"hold_seconds": x["seconds"]} if x.get("seconds") else {"reps": x.get("reps")}),
                             **({} if "hold" in x else {"weight_kg": x.get("weight")}), **per_set_out(x), **supersets.mark(x)}
                            for x in s.content["exercises"]]
    if s.content.get("steps"):
        out["steps"] = [{"kind": x.get("kind") or "work", "label": x.get("label") or "", "zone": x.get("zone"),
                         "minutes": x.get("minutes"), "target": x.get("target") or ""} for x in s.content["steps"]]
    return out


def _started(db: Session, s: PlannedSession) -> bool:
    return bool(db.scalar(select(func.count()).select_from(SetLog).where(SetLog.session_id == s.id))) or bool(
        db.scalar(select(func.count()).select_from(SessionResult).where(SessionResult.session_id == s.id)))


# ---- sets of a planned exercise -------------------------------------------------------------------
# A planned exercise has `sets`, `reps` and `weight`. When the sets differ (a pyramid, a top set and back-off
# sets) it also has `per_set`, one {"reps", "weight"} per set; `reps` and `weight` are then its heaviest set.
def set_list(x: dict[str, Any]) -> list[dict[str, Any]]:
    """Every set of a planned exercise, in order: [{"reps", "weight"}]."""
    per = x.get("per_set")
    if per and len(per) == x.get("sets"):
        return [{"reps": st.get("reps"), "weight": st.get("weight")} for st in per]
    return [{"reps": x.get("reps"), "weight": x.get("weight")} for _ in range(int(x.get("sets") or 0))]


def with_sets(entry: dict[str, Any], sets: list[dict[str, Any]]) -> dict[str, Any]:
    """The entry with these sets: `per_set` only when they differ."""
    out = {k: v for k, v in entry.items() if k != "per_set"}
    top = max(sets, key=lambda st: st.get("weight") or 0)
    out.update(sets=len(sets), reps=top["reps"], weight=top["weight"])
    if any(st != sets[0] for st in sets[1:]):
        out["per_set"] = [{"reps": st["reps"], "weight": st["weight"]} for st in sets]
    return out


def per_set_out(x: dict[str, Any]) -> dict[str, Any]:
    """`per_set` for the AI (weight_kg as in the tools), when the sets differ."""
    if not x.get("per_set"):
        return {}
    return {"per_set": [{"reps": st["reps"], "weight_kg": st["weight"]} for st in set_list(x)]}


def apply_target(x: dict[str, Any], t: dict[str, Any]) -> dict[str, Any]:
    """A planned exercise with the coach's next target: its own sets when the target has them, else the target
    weight on every set (and its reps too, unless the program gives each set its own reps)."""
    new = {k: v for k, v in x.items() if k != "first"}
    if t.get("why"):
        new["why"] = t["why"]
    if t.get("per_set"):
        return with_sets(new, [{"reps": st["reps"], "weight": st["weight"]} for st in t["per_set"]])
    reps_differ = len({st["reps"] for st in set_list(x)}) > 1
    return with_sets(new, [{"reps": st["reps"] if reps_differ or not t.get("reps") else t["reps"],
                            "weight": t["weight"]} for st in set_list(x)])


def dose_text(x: dict[str, Any]) -> str:
    """'3 × 8', or '3 sets: 5, 8, 8' when the reps differ."""
    reps = [st["reps"] for st in set_list(x)]
    if len(set(reps)) > 1:
        return f"{len(reps)} sets: {', '.join(str(r) for r in reps)}"
    return f"{x.get('sets')} × {x.get('reps')}"


# ---- checking a proposed plan --------------------------------------------------------------------
def hold_text(sets: int, seconds: int | None, reps: int | None) -> str:
    return f"{sets} × {seconds} s" if seconds else f"{sets} × {reps}"


def hold_seconds(e: Exercise, seconds: int | None, reps: int | None) -> int | None:
    """Seconds per set for an exercise logged in seconds (a plank, a neck hold). A number given as reps is read as
    seconds when it is one (10 or more: nobody does 25 side planks); else the entry's default."""
    if seconds:
        return seconds
    if e.logging != "seconds":
        return None
    if reps and reps >= 10:
        return reps
    return (e.defaults or {}).get("seconds") or 30


def hold_rest(e: Exercise) -> int:
    """Seconds of rest after a set held for time: the timer in the session waits that long before the next one."""
    return int((e.defaults or {}).get("rest") or 0)


def exercise_entry(db: Session, e: Exercise, x: Any, lifts: dict[str, dict[str, Any]], missing: set[str],
                   gym_name: str = "the gym") -> dict[str, Any]:
    """One planned exercise in the shape the session screen reads. Raises ToolRejected with the reason."""
    return _entry(db, e, x, lifts, missing, gym_name) | supersets.mark({"superset": getattr(x, "superset", None)})


def _entry(db: Session, e: Exercise, x: Any, lifts: dict[str, dict[str, Any]], missing: set[str], gym_name: str) -> dict[str, Any]:
    if e.equipment and e.equipment in missing:
        raise ToolRejected(f"{e.slug} needs {e.equipment.lower()}, which {gym_name} lacks.")
    if e.kind == "mobility" or x.hold_seconds or e.logging == "seconds":
        seconds = hold_seconds(e, x.hold_seconds, x.reps)
        return {"id": e.slug, "sets": x.sets, "hold": hold_text(x.sets, seconds, x.reps),
                **({"seconds": seconds} if seconds else {"reps": x.reps}), "why": x.why.strip()}
    weight, first = None, False
    if takes_weight(e):
        known = lifts.get(e.slug)
        if known and known["top"] > 0:
            weight = x.weight_kg if x.weight_kg is not None else known["top"]
            try:
                coach_ai.check_weight_jump(known["top"], weight)
            except ToolRejected as err:
                raise ToolRejected(f"{e.slug}: {err}") from err
        else:
            first = e.equipment not in ASSISTED  # no history: the user finds the weight on the day
    entry = {"id": e.slug, "muscles": muscle_text(e.primary_muscles, e.secondary_muscles), "sets": x.sets,
             "reps": x.reps, "weight": weight, "rest": 120 if len(e.primary_muscles + e.secondary_muscles) > 2 else 75,
             "equipment": e.equipment, "why": x.why.strip(), "swaps": alternatives(db, e, missing)}
    per = getattr(x, "per_set", None)
    if per:  # explicit weights per set only where there is a weight to start from (else found on the day)
        heaviest = max((st.weight_kg for st in per if st.weight_kg is not None), default=None)
        if weight is not None and heaviest is not None and heaviest != weight:
            try:
                coach_ai.check_weight_jump(lifts[e.slug]["top"], heaviest)
            except ToolRejected as err:
                raise ToolRejected(f"{e.slug}: {err}") from err
        entry = with_sets(entry, [{"reps": st.reps, "weight": st.weight_kg if st.weight_kg is not None and weight is not None
                                   else weight} for st in per])
    if first:
        entry["first"] = True
    if not takes_weight(e) or e.equipment in ASSISTED:
        entry["bodyweight"] = True
    return entry


def endurance_steps(steps: list[Any]) -> list[dict[str, Any]]:
    labels = {"warmup": "Warm-up", "work": "Main part", "recover": "Recovery", "cooldown": "Cool-down"}
    return [{"label": st.label or labels[st.kind], "minutes": st.minutes, "zone": st.zone, "target": st.target or "",
             "kind": st.kind} for st in steps]


def check_plan(db: Session, user: User, args: Any, today: dt.date, must_list: list[dt.date] | None = None
               ) -> list[dict[str, Any]]:
    """Validate a propose_week_plan call against the library, the gym, the user's days and the logged weights.

    Returns the sessions as column dicts ready to save. Raises ToolRejected listing every problem, so the model
    can fix them in one go."""
    problems: list[str] = []
    p = profile_svc.get_profile(db, user)
    avail = (p.availability if p else {}) or {}
    gym, missing = _missing_equipment(db, user)
    lifts = last_lifts(db, user)
    listed = {d.date for d in args.days}
    # days the user offered for this week only, also where the profile says no, with the time they named
    limits = getattr(args, "limits", None)
    offered = {r.date: r.max_minutes for r in limits.day_rules if r.allow == "train"} if limits else {}
    if must_list and (gaps := [d for d in must_list if d not in listed]):
        problems.append("List every day you were asked to plan; missing: " + ", ".join(d.isoformat() for d in gaps)
                        + " (a rest day has an empty sessions list).")
    slugs = {x.exercise for d in args.days for s in d.sessions for x in (s.exercises or [])}
    library = {e.slug: e for e in db.scalars(select(Exercise).where(
        Exercise.slug.in_(slugs), (Exercise.owner_id.is_(None)) | (Exercise.owner_id == user.id)))} if slugs else {}
    all_slugs: list[str] | None = None
    out: list[dict[str, Any]] = []
    for d in sorted(args.days, key=lambda d: d.date):
        if d.date < today:
            if d.sessions:
                problems.append(f"{d.date} is in the past; plan from {today} on.")
            continue
        day = avail.get(fmt.wd(d.date), {})
        if d.date in offered:
            total, most = sum(s.minutes for s in d.sessions), offered[d.date]
            if most and total > most + OVER_DATED_TIME_MINUTES:
                problems.append(f"{d.date}: {total} min planned but the user has only {most} min that day.")
            elif total > MAX_DAY_MINUTES:
                problems.append(f"{d.date}: {total} min is more than a day of training should be (at most {MAX_DAY_MINUTES}).")
        elif avail and d.sessions:
            total = sum(s.minutes for s in d.sessions)
            if not day.get("on"):
                if any(s.kind != "mobility" for s in d.sessions) or total > STRETCH_ON_OFF_DAY_MINUTES:
                    problems.append(f"{d.date} ({fmt.wd(d.date)}) is not a training day for this user: "
                                    f"only a stretch of up to {STRETCH_ON_OFF_DAY_MINUTES} min fits there. If they offered "
                                    "it for this week, add a day_rule 'train' for it in limits.")
            elif day.get("minutes") and total > int(day["minutes"]) + OVER_TIME_MINUTES:
                problems.append(f"{d.date}: {total} min planned but only {day['minutes']} min are available.")
            elif total > MAX_DAY_MINUTES:
                problems.append(f"{d.date}: {total} min is more than a day of training should be (at most {MAX_DAY_MINUTES}).")
        for s in d.sessions:
            row: dict[str, Any] = {"date": d.date, "kind": s.kind, "sport": s.sport or "", "title": s.title.strip(),
                                   "minutes": s.minutes, "summary": s.summary.strip(),
                                   "gym_id": gym.id if gym and s.kind == "strength" else None}
            if s.kind == "endurance":
                steps = endurance_steps(s.steps)
                row["minutes"] = sum(st.minutes for st in s.steps)  # the steps are the truth
                row["content"] = {"steps": steps, "notes": [n.strip() for n in (s.notes or []) if n.strip()]}
                out.append(row)
                continue
            entries = []
            for x in s.exercises:
                e = library.get(x.exercise)
                if e is None:
                    if all_slugs is None:
                        all_slugs = list(db.scalars(select(Exercise.slug)))
                    near = difflib.get_close_matches(x.exercise, all_slugs, n=3, cutoff=0.5)
                    problems.append(f"Unknown exercise id {x.exercise!r}" + (f"; did you mean {', '.join(near)}?" if near else
                                                                             "; use an id from the library."))
                    continue
                try:
                    entries.append(exercise_entry(db, e, x, lifts, missing, gym.name if gym else "the gym"))
                except ToolRejected as err:
                    problems.append(str(err))
            if odd := supersets.uneven(s.exercises):
                problems.append(f"{s.title}: the superset of {' and '.join(odd)} needs the same number of sets in each.")
            row["content"] = {"exercises": supersets.tidy(entries, s.kind)}
            out.append(row)
    problems += week_rules(db, user, args.week_start, out, listed, limits, today)
    if not problems and must_list and not out:
        problems.append("The plan has no session at all. Plan at least the days the user can train.")
    if problems:
        raise ToolRejected("The plan was not saved. Fix this and call propose_week_plan again:\n- " + "\n- ".join(problems[:10]))
    return out


def _hard(steps: list[dict[str, Any]]) -> bool:
    """Interval or tempo work: a main-part step in zone 4 or 5."""
    return any((st.get("zone") or 0) >= 4 and st.get("kind") not in ("warmup", "cooldown") for st in steps)


def _sets_by_group(db: Session, sessions: list[dict[str, Any]]) -> dict[str, int]:
    """Strength sets per muscle group (main muscles only) over the sessions."""
    slugs = {x["id"] for r in sessions if r["kind"] == "strength" for x in r["content"].get("exercises", [])}
    lib = {e.slug: e for e in db.scalars(select(Exercise).where(Exercise.slug.in_(slugs)))} if slugs else {}
    out: dict[str, int] = {}
    for r in sessions:
        if r["kind"] != "strength":
            continue
        for x in r["content"].get("exercises", []):
            e = lib.get(x["id"])
            for g in {MUSCLE_GROUPS[m.lower()] for m in (e.primary_muscles if e else []) if m.lower() in MUSCLE_GROUPS}:
                out[g] = out.get(g, 0) + int(x.get("sets") or 0)
    return out


def week_rules(db: Session, user: User, week_start: dt.date, rows: list[dict[str, Any]], listed: set[dt.date],
               limits: Any = None, today: dt.date | None = None) -> list[str]:
    """What the user asked for (the `limits` the coach read from their words) for the whole week: the proposed
    sessions plus what stays (done, started or on days not listed). Training-science defaults (hard sessions a
    week, interval length, leg balance) are guidance in ai/prompts/guidelines.txt, not checks: the coach weighs
    them for this user."""
    if limits is None:
        limits = SimpleNamespace(day_rules=[], rest_days_per_week=None, ramp_up=False)  # the days marked off still count
    kept = [{"date": s.date, "kind": s.kind, "title": s.title, "minutes": s.minutes, "content": s.content or {}}
            for s in db.scalars(select(PlannedSession).where(
                PlannedSession.user_id == user.id, PlannedSession.status != "moved",
                PlannedSession.date >= week_start, PlannedSession.date < week_start + dt.timedelta(days=7)))
            if s.date not in listed or s.status != "planned" or _started(db, s)]
    week = rows + kept
    hard: dict[dt.date, list[str]] = {}
    for r in week:
        if r["kind"] == "endurance" and _hard(r["content"].get("steps", [])):
            hard.setdefault(r["date"], []).append(r["title"])
    for i in range(7):
        d = week_start + dt.timedelta(days=i)
        for a in own_on(db, user, d):
            if a["intensity"] == "hard":
                hard.setdefault(d, []).append(f"{a['title']} (own activity)")
    return limit_problems(db, user, week_start, rows, week, hard, limits, today or clock.today())


def limit_problems(db: Session, user: User, week_start: dt.date, rows: list[dict[str, Any]], week: list[dict[str, Any]],
                   hard: dict[dt.date, list[str]], limits: Any, today: dt.date) -> list[str]:
    """The plan keeps what the coach itself read from the user's words (the `limits` of propose_week_plan):
    dated days off, rest days a week and a gentle start."""
    out: list[str] = []
    days = [d for d in (week_start + dt.timedelta(days=i) for i in range(7)) if d >= today]
    by_day: dict[dt.date, list[dict[str, Any]]] = {}
    for r in week:
        by_day.setdefault(r["date"], []).append(r)

    def leg_sets(rs: list[dict[str, Any]]) -> int:
        g = _sets_by_group(db, rs)
        return sum(g.get(m, 0) for m in LEGS)

    named = {r.date for r in limits.day_rules}  # what the user says now goes before what they marked in the app
    marked = [SimpleNamespace(date=d, allow=allow, why="marked as a day off in the app")
              for d, allow in profile_svc.days_off(db, user).items() if d not in named]
    for rule in [*limits.day_rules, *marked]:
        if rule.date not in days:
            continue
        mine = [r for r in rows if r["date"] == rule.date]
        when = f"{rule.date} ({rule.why.strip()})"
        if rule.allow == "nothing" and mine:
            out.append(f"{when}: the user cannot train that day, so leave it without sessions.")
        elif rule.allow == "stretch" and (any(r["kind"] != "mobility" for r in mine)
                                          or sum(r["minutes"] for r in mine) > STRETCH_ON_OFF_DAY_MINUTES):
            out.append(f"{when}: only a stretch of up to {STRETCH_ON_OFF_DAY_MINUTES} min that day.")
        elif rule.allow == "easy" and (any(r["kind"] == "endurance" and _hard(r["content"].get("steps", [])) for r in mine)
                                       or leg_sets([r for r in mine if r["kind"] == "strength"])):
            out.append(f"{when}: keep that day easy, no zone 4-5 work and no leg strength.")

    if limits.rest_days_per_week:
        need = int(limits.rest_days_per_week * len(days) / 7 + 0.5)
        own = {d for d in days if own_on(db, user, d)}
        rest = [d for d in days if d not in own and all(r["kind"] == "mobility" for r in by_day.get(d, []))]
        if len(rest) < need:
            out.append(f"The user wants {limits.rest_days_per_week} rest days a week: {need} of the days from {days[0]} "
                       f"need to be rest days (no session or only a stretch), the plan has {len(rest)}.")

    if limits.ramp_up:
        if len(hard) > 1:
            out.append(f"The user asked to start gently: at most one hard session this week, the plan has {len(hard)}.")
        out += [f"{r['date']} {r['title']!r} lasts {r['minutes']} min: in a gentle start no session is over 90 min."
                for r in rows if r["minutes"] > 90]
    return out


def preview(db: Session, user: User, args: Any, rows: list[dict[str, Any]]) -> list[dict[str, str]]:
    """Before/after per listed day, for the confirm card: {day, from, to}."""
    from app.services.plan import week_sessions

    current = week_sessions(db, user, args.week_start)
    out = []
    for d in sorted(args.days, key=lambda d: d.date):
        stays = [s for s in current if s.date == d.date and (s.status != "planned" or _started(db, s))]
        old = [s for s in current if s.date == d.date and s.status == "planned" and not _started(db, s)]
        new = without_kept([r for r in rows if r["date"] == d.date], stays)
        before, after = [s.title for s in old], [r["title"] for r in new]
        if before == after:  # the same workouts with other content: say how long they are now, or that they changed
            for i, (s, r) in enumerate(zip(old, new)):
                if _dose(s.content or {}) == _dose(r["content"]) and s.minutes == r["minutes"]:
                    continue
                if s.minutes != r["minutes"]:
                    before[i], after[i] = f"{s.title}, {s.minutes} min", f"{r['title']}, {r['minutes']} min"
                else:
                    after[i] = f"{r['title']}, adjusted"
        if before != after:
            out.append({"day": f"{fmt.wd(d.date)} {d.date.day}", "from": ", ".join(before) or "Rest",
                        "to": ", ".join(after) or "Rest"})
    return out


def _dose(content: dict[str, Any]) -> list[Any]:
    """What is actually trained in a session, to see whether a change keeps it as it is."""
    return [(x["id"], x.get("seconds"), [(st["reps"], st["weight"]) for st in set_list(x)], x.get("superset")) for x in content.get("exercises", [])
            ] + [(st.get("zone"), st.get("minutes")) for st in content.get("steps", [])]


# ---- saving ---------------------------------------------------------------------------------------
# What the user did by hand (services/by_hand.py) is marked in a session's content: `planned_on` is the day the program
# has the workout on when it stands on another one, `extra` a workout trained on top of the plan.
def planned_on(s: PlannedSession) -> dt.date:
    """The day of the plan this session stands for."""
    day = (s.content or {}).get("planned_on")
    return dt.date.fromisoformat(day) if day else s.moved_from or s.date


def _by_hand(s: PlannedSession, edited: bool) -> bool:
    c = s.content or {}
    return bool(c.get("planned_on") or c.get("extra") or (edited and c.get("edited")))


def _named(s: PlannedSession, r: dict[str, Any]) -> bool:
    return s.kind == r["kind"] and s.title.strip().lower() == str(r["title"]).strip().lower()


def without_kept(rows: list[dict[str, Any]], kept: list[PlannedSession], refill: bool = False,
                 since: dt.date | None = None) -> list[dict[str, Any]]:
    """The rows still to add: a session that stays (done, skipped, moved or started) already covers the same row
    on its day, one for one. Without this a day refilled after its stretch was ticked off got that stretch again.

    With `refill` the rows are a day's plan put there again (from the program, or by Undo), not a new wish: then a
    session done on another day covers the day it was planned for, and one under another title (the plan was changed
    since) covers a row of its kind. One moved by hand covers its workout wherever the plan has it now
    (`since`: the first day being filled; what was planned before it covers nothing there)."""
    left, out = [s for s in kept if not (refill and (s.content or {}).get("extra"))], list(rows)
    fits = [lambda s, r: s.date == r["date"] and _named(s, r)]
    if refill:
        def day(r: dict[str, Any]) -> str:  # a row from a snapshot can be one moved by hand itself
            return r["content"].get("planned_on") or r["date"].isoformat()
        fits = [lambda s, r: planned_on(s).isoformat() == day(r) and _named(s, r),
                lambda s, r: since is not None and "planned_on" in (s.content or {}) and planned_on(s) >= since and _named(s, r),
                lambda s, r: planned_on(s).isoformat() == day(r) and s.kind == r["kind"]]
    for fit in fits:
        rest = []
        for r in out:
            hit = next((s for s in left if fit(s, r)), None)
            if hit is None:
                rest.append(r)
            else:
                left.remove(hit)
        out = rest
    return out


def _clear_days(db: Session, user: User, days: list[dt.date], keep: Callable[[PlannedSession], bool] = lambda s: False
                ) -> list[PlannedSession]:
    """Take the sessions not yet started off these days, except those to `keep`. Returns the ones that stay, those
    planned for one of the days and standing on another included."""
    kept = []
    for s in db.scalars(select(PlannedSession).where(PlannedSession.user_id == user.id, or_(
            PlannedSession.date.in_(days), PlannedSession.moved_from.in_(days),
            PlannedSession.content["planned_on"].astext.in_([d.isoformat() for d in days])))):
        if s.status != "planned" or _started(db, s) or keep(s):
            kept.append(s)
        elif s.date in days:
            db.delete(s)
    db.flush()
    return kept


def _still_planned(db: Session, kept: list[PlannedSession], rows: list[dict[str, Any]], days: list[dt.date]
                   ) -> list[PlannedSession]:
    """Of the sessions that stay: not one changed by hand whose workout the plan has dropped."""
    def dropped(s: PlannedSession) -> bool:
        return (s.status == "planned" and _by_hand(s, True) and not (s.content or {}).get("extra")
                and planned_on(s) in days and not _started(db, s)
                and _row_for(s, rows) is None)
    return [s for s in kept if not dropped(s)]


def _row_for(s: PlannedSession, rows: list[dict[str, Any]]) -> dict[str, Any] | None:
    day = [r for r in rows if r["date"] == planned_on(s) and r["kind"] == s.kind]
    return next((r for r in [*day, *rows] if _named(s, r)), day[0] if day else None)


def save_plan(db: Session, user: User, args: Any, rows: list[dict[str, Any]], today: dt.date,
              refill: bool = False, keep_edited: bool = False) -> dict[str, Any]:
    """Replace the not-yet-started sessions on the listed days with the checked ones. `refill`: the rows come from
    the program (`without_kept`), without the workouts the user deleted from this week, and what the user moved or added
    by hand stays (`keep_edited`: also a session they edited). A plan for one week says nothing about the goal, so the
    profile stays as it is."""
    now = clock.now()
    days = [d.date for d in args.days if d.date >= today]
    kept = _clear_days(db, user, days, (lambda s: _by_hand(s, keep_edited)) if refill else (lambda s: False))
    if refill:
        stays = _still_planned(db, kept, rows, days)
        for s in kept:
            if s not in stays:
                db.delete(s)
        kept = stays
        for s in kept:  # moved by hand: it keeps its day and takes what the plan has for it now
            if "planned_on" in (s.content or {}) and s.status == "planned" and not (keep_edited and s.content.get("edited")) \
                    and not _started(db, s) and (r := _row_for(s, rows)):
                s.title, s.minutes, s.summary, s.gym_id = r["title"], r["minutes"], r["summary"], r["gym_id"]
                s.content = {**r["content"], **{k: s.content[k] for k in ("planned_on", "rolled_from") if k in s.content}}
        db.flush()
    week = db.scalar(select(PlanWeek).where(PlanWeek.user_id == user.id, PlanWeek.week_start == args.week_start))
    if refill:
        rows = delete_planned.without_deleted(rows, week)
    rows = without_kept(rows, kept, refill, days[0] if days else None)
    if week is None:
        week = PlanWeek(user_id=user.id, week_start=args.week_start)
        db.add(week)
        db.flush()
    week.label, week.split, week.split_reason = fmt.week_range(args.week_start), args.split.strip(), args.split_reason.strip()
    taken = set(db.scalars(select(PlannedSession.slug).where(PlannedSession.user_id == user.id)))
    for r in rows:
        n, base = 1, f"{r['date']:%y%m%d}-{SHORT[r['kind']]}"
        while f"{base}-{n}" in taken:
            n += 1
        taken.add(f"{base}-{n}")
        db.add(PlannedSession(user_id=user.id, week_id=week.id, slug=f"{base}-{n}", status="planned", **r))
    p = profile_svc.get_profile(db, user)
    if p is None:
        p = Profile(user_id=user.id)
        db.add(p)
    if not p.muscle_targets:  # the ranges Progress falls back to; a focus comes with the approach or the program
        p.muscle_targets = muscle_targets([])
    week.updated_at = now  # newer than the profile's last change: not out of date
    db.commit()
    return {"saved": True, "sessions": len(rows), "week_start": args.week_start.isoformat()}


# ---- undo of an applied change ----------------------------------------------------------------------
UNDO_FIELDS = ("slug", "kind", "sport", "title", "minutes", "gym_id", "summary", "content")


def snapshot(db: Session, user: User, week_start: dt.date, days: list[dt.date]) -> dict[str, Any]:
    """The not-yet-started sessions of these days as they are now, before a change replaces them (JSON)."""
    week = db.scalar(select(PlanWeek).where(PlanWeek.user_id == user.id, PlanWeek.week_start == week_start))
    rows = db.scalars(select(PlannedSession).where(PlannedSession.user_id == user.id, PlannedSession.date.in_(days),
                                                   PlannedSession.status == "planned").order_by(PlannedSession.id))
    return {"week_start": week_start.isoformat(), "days": [d.isoformat() for d in days],
            "week": {"split": week.split, "split_reason": week.split_reason} if week else None,
            "sessions": [{k: getattr(s, k) for k in UNDO_FIELDS} | {"date": s.date.isoformat()}
                         for s in rows if not _started(db, s)]}


def restore(db: Session, user: User, snap: dict[str, Any]) -> None:
    """Put a snapshot back. A session started or done since then stays and takes the place of its old row."""
    today = clock.today()
    days = [d for x in snap["days"] if (d := dt.date.fromisoformat(x)) >= today]
    kept = _clear_days(db, user, days)
    week_start = dt.date.fromisoformat(snap["week_start"])
    week = db.scalar(select(PlanWeek).where(PlanWeek.user_id == user.id, PlanWeek.week_start == week_start))
    if week is not None and snap["week"] is None and not kept:
        db.delete(week)  # the change had planned an empty week
        week = None
    elif week is not None and snap["week"]:
        week.split, week.split_reason = snap["week"]["split"], snap["week"]["split_reason"]
    rows = [{**r, "date": dt.date.fromisoformat(r["date"])} for r in snap["sessions"]]
    if any_day.on(user) and week_start == clock.monday(today):  # what is still open stands on today
        rows = [{**r, "date": today, "content": any_day.rolled(r["content"], r["date"])} if r["date"] < today else r for r in rows]
    put_back(db, user, week, without_kept([r for r in rows if r["date"] in days], kept, refill=True))


def put_back(db: Session, user: User, week: PlanWeek | None, rows: list[dict[str, Any]]) -> list[PlannedSession]:
    """Sessions from a snapshot (UNDO_FIELDS and `date`) are in the plan again, under their old id where it is free."""
    back = []
    taken = set(db.scalars(select(PlannedSession.slug).where(PlannedSession.user_id == user.id)))
    places = set(db.scalars(select(Gym.id).where(Gym.user_id == user.id)))
    for r in rows:
        if r["gym_id"] is not None and r["gym_id"] not in places:  # that gym was deleted since: where the user trains now
            gym, _ = _missing_equipment(db, user)
            r["gym_id"] = gym.id if gym else None
        slug, n = r["slug"], 1
        while r["slug"] in taken:
            n += 1
            r["slug"] = f"{slug}-{n}"
        taken.add(r["slug"])
        back.append(PlannedSession(user_id=user.id, week_id=week.id if week else None, status="planned", **r))
        db.add(back[-1])
    return back


# ---- the AI call ----------------------------------------------------------------------------------
def missing(db: Session, user: User) -> list[str]:
    """What planning still needs: "goal" (in the user's words) and/or "days" (at least one training day)."""
    p = profile_svc.get_profile(db, user)
    gaps = []
    if not (p and p.statement.strip()):
        gaps.append("goal")
    if not (p and any(v.get("on") for v in (p.availability or {}).values())):
        gaps.append("days")
    return gaps


def ready(db: Session, user: User) -> bool:
    """Enough is known to plan: a goal in the user's words and at least one training day."""
    return not missing(db, user)


def _no_step(_: int) -> None:
    pass


def generate(db: Session, user: User, week_start: dt.date, note: str = "",
             step: Callable[[int], None] = _no_step) -> dict[str, Any]:
    """Plan one week (from today on) and the program's later weeks from the program. Only without a program, or when the agreed approach is newer
    than it, the coach is asked (one AI call that writes the program for several weeks); a week is never planned
    from scratch by the AI."""
    from app.services import programs

    today = clock.today()
    if not ready(db, user):
        raise coach_ai.AiUnavailable("Tell the app your goal and your training days first (Me > Your goal, Your week).")
    if not window(week_start, today):
        raise coach_ai.AiUnavailable("That week is over.")
    p = programs.active(db, user)
    if p is None or programs.outdated(db, user, p):
        p = programs.make(db, user, note, step)  # plans every week of the new program itself
        if week_start == clock.monday(today):
            return {"saved": True, "sessions": _count(db, user, week_start, today), "week_start": week_start.isoformat()}
    # this week and every later planned one: they all come from the same program
    later = [w for w in programs.weeks_to_fill(db, user, p, today) if w > week_start]
    result = programs.fill_week(db, user, p, week_start, today)
    for w in later:
        programs.fill_week(db, user, p, w, today)
    return result


def _count(db: Session, user: User, week_start: dt.date, today: dt.date) -> int:
    return db.scalar(select(func.count()).select_from(PlannedSession).where(
        PlannedSession.user_id == user.id, PlannedSession.date.in_(window(week_start, today)))) or 0


# ---- background job -------------------------------------------------------------------------------
def _expire(db: Session, user: User) -> None:
    """A job that never finished (the server restarted meanwhile) must not block the next one."""
    cutoff = clock.now() - dt.timedelta(minutes=JOB_TIMEOUT_MINUTES)
    for j in db.scalars(select(Job).where(Job.user_id == user.id, Job.status == "running", Job.created_at < cutoff)):
        j.status, j.message, j.finished_at = "error", "Planning was interrupted. Try again.", clock.now()
    db.commit()


def job_view(db: Session, user: User) -> dict[str, Any] | None:
    _expire(db, user)
    j = db.scalar(select(Job).where(Job.user_id == user.id, Job.kind == "plan_week").order_by(Job.id.desc()).limit(1))
    if j is None:
        return None
    return {"id": j.id, "status": j.status, "message": j.message, "weekStart": j.data.get("week_start", ""),
            "steps": steps_view(j.data.get("step", 0)) if j.status == "running" and j.data.get("writes") else []}


# What writing a program goes through, for the user who waits. `programs.make` says where it is (0 = the first one).
PROGRAM_STEPS = ("Reading your goal and days", "Writing the workouts", "Checking it is safe for you", "Filling your weeks")


def steps_view(at: int) -> list[dict[str, str]]:
    return [{"label": label, "state": "done" if i < at else "now" if i == at else "next"}
            for i, label in enumerate(PROGRAM_STEPS)]


def start_job(db: Session, user: User, week_start: dt.date, note: str = "", now: dt.datetime | None = None
              ) -> tuple[dict[str, Any], int | None]:
    """Create the job row. Returns (view, job id to run) or (view of the running job, None)."""
    if not coach_ai.ai_on(db, user):
        raise coach_ai.AiOff("Planning needs the AI coach, which is switched off (manual mode).")
    if not ready(db, user):
        raise coach_ai.AiUnavailable("Tell the app your goal and your training days first (Me > Your goal, Your week).")
    _expire(db, user)
    running = db.scalar(select(Job).where(Job.user_id == user.id, Job.kind == "plan_week", Job.status == "running"))
    if running is not None:
        return job_view(db, user), None  # type: ignore[return-value]
    writes = _writes_program(db, user)
    j = Job(user_id=user.id, kind="plan_week", status="running", created_at=now or clock.now(),
            message="The coach is writing your program…" if writes else "Filling your week from your program…",
            data={"week_start": week_start.isoformat(), "note": note, "writes": writes})
    db.add(j)
    db.commit()
    return job_view(db, user), j.id  # type: ignore[return-value]


def _writes_program(db: Session, user: User) -> bool:
    """The coach writes a program first (a minute or two); else the week is only filled from the one there is."""
    from app.services import programs
    p = programs.active(db, user)
    return p is None or programs.outdated(db, user, p)


def run_job(job_id: int) -> None:
    """Runs after the response, in its own database session. Never raises."""
    from app.db import SessionLocal

    with SessionLocal() as db:
        j = db.get(Job, job_id)
        user = db.get(User, j.user_id) if j else None
        if j is None or user is None:
            return
        def step(at: int) -> None:
            j.data = {**j.data, "step": at}
            db.commit()  # the waiting screen polls it from its own session

        try:
            result = generate(db, user, dt.date.fromisoformat(j.data["week_start"]), j.data.get("note", ""), step)
            j.status, j.message = "done", f"Your plan is ready: {result['sessions']} sessions."
            db.commit()
            from app.services import importance, muscle_check
            muscle_check.check_program(db, user)  # best effort, once per exercise
            importance.rate_planned(db, user)  # the same: what stays when time is short
        except coach_ai.AiError as e:
            db.rollback()
            j.status, j.message = "error", str(e)
        except Exception as e:  # noqa: BLE001 - a job must end in a state the user can read
            db.rollback()
            log.exception("planning job %s failed", job_id)
            j.status, j.message = "error", f"Planning failed ({type(e).__name__}). Try again."
        j.finished_at = clock.now()
        db.commit()


def auto_plan(db: Session, user: User, now: dt.datetime | None = None) -> str | None:
    """Worker pass: plan this week if it has no plan yet, and next week from Sunday afternoon on. With a program
    that costs no AI call, and every week of the program block that is still empty is planned too; without one the coach writes the program first. At the end of the program the coach
    reviews it once and suggests the next one in the chat. Returns the week it planned (ISO date) or None.
    A failed attempt is not repeated for six hours."""
    from app.services import approach, programs

    now = now or clock.now()
    today = now.date()
    p = programs.active(db, user)
    ai = coach_ai.ai_on(db, user)
    # Without the coach, weeks come only from the program the user wrote: no AI, no setup needed, no review.
    if ai and not ready(db, user):
        return None
    if ai and approach.pending(db, user) is not None:
        return None  # the coach's suggestion waits for the user's answer: no plan over their head
    if ai and p is not None and programs.ended(p, today) and p.review_at is None:
        try:
            programs.review(db, user)
        except coach_ai.AiError as e:
            log.warning("program review for user %s failed: %s", user.id, e)
    cur = clock.monday(today)
    wanted = [cur] + ([cur + dt.timedelta(weeks=1)] if today.weekday() == 6 and now.hour >= 16 else [])
    if p is not None and (not ai or not programs.outdated(db, user, p)):
        # the whole program block is planned up front (a program from before that has only its first weeks)
        planned = set(db.scalars(select(PlanWeek.week_start).where(PlanWeek.user_id == user.id, PlanWeek.week_start >= cur)))
        filled = [w for w in sorted(set(wanted) | set(programs.block_weeks(p, today))) if w not in planned]
        for week_start in filled:
            programs.fill_week(db, user, p, week_start, today)
        return filled[0].isoformat() if filled else None
    if not ai:
        return None
    for week_start in wanted:
        if db.scalar(select(PlanWeek).where(PlanWeek.user_id == user.id, PlanWeek.week_start == week_start)):
            continue
        recent = db.scalar(select(Job).where(Job.user_id == user.id, Job.kind == "plan_week",
                                             Job.data["week_start"].astext == week_start.isoformat(),
                                             Job.created_at > now - dt.timedelta(hours=6)))
        if recent is not None:
            continue
        _, job_id = start_job(db, user, week_start, now=now)
        if job_id is not None:
            run_job(job_id)
            return week_start.isoformat()
    return None


def plan_after_approach(db: Session, user: User) -> tuple[dict[str, Any] | None, int | None]:
    """The user agreed an approach: plan this week from today (on a Sunday the coming week) in the background.
    Returns (job view, job id to run) like start_job; (None, None) when planning cannot start."""
    today = clock.today()
    week_start = clock.monday(today) + dt.timedelta(weeks=1 if today.weekday() == 6 else 0)
    try:
        return start_job(db, user, week_start)
    except coach_ai.AiError:
        return None, None


def delete_plan(db: Session, user: User, week_start: dt.date) -> None:
    """Forget the not-yet-started sessions of a week (used by tests and by 'start over')."""
    days = [week_start + dt.timedelta(days=i) for i in range(7)]
    for s in db.scalars(select(PlannedSession).where(PlannedSession.user_id == user.id, PlannedSession.date.in_(days))):
        if s.status == "planned" and not _started(db, s):
            db.delete(s)
    db.execute(delete(PlanWeek).where(PlanWeek.user_id == user.id, PlanWeek.week_start == week_start))
    db.commit()
