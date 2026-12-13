"""Weekly planning: what the AI is given, how its plan is checked and saved, and the background job.

The AI proposes; this module decides what is saved. A plan is plain data in `planned_sessions`
(the same rows manual mode will write later), and nothing half-checked is ever stored.
"""
import datetime as dt
import difflib
import json
import logging
from typing import Any

from sqlalchemy import delete, func, select
from sqlalchemy.orm import Session

from app.ai import planner
from app.ai.planner import ToolRejected
from app.ai.tools import tool_defs
from app.config import get_settings
from app.models import (
    Exercise, Gym, GymMissingEquipment, Job, PlannedSession, PlanWeek, Profile, SessionResult, SetLog, User,
)
from app.services import body_weight, clock, fmt
from app.services import coach_ai
from app.services import profile as profile_svc
from app.services.library import alternatives, muscle_text
from app.services.progress import MUSCLE_GROUPS

log = logging.getLogger(__name__)

# Equipment that takes a weight. Everything else (bodyweight, bands, balls) is planned without one.
LOADABLE = {"Barbell", "Trap bar", "Dumbbells", "Kettlebell", "Cable machine", "Smith machine", "EZ bar", "T-bar row",
            "Weight plate", "Medicine ball", "Dip bars", "Pull-up bar"}
ASSISTED = {"Dip bars", "Pull-up bar"}  # weight optional: bodyweight unless the user adds some
# Weekly sets per muscle group: a range that keeps what you have, and a higher one for groups in focus.
GROUPS = ["Core", "Neck", "Quads", "Hamstrings", "Glutes", "Upper back", "Chest", "Shoulders", "Arms"]
KEEP_RANGE = {"Neck": (2, 8), "Arms": (2, 8)}
FOCUS_RANGE = {"Neck": (6, 12), "Arms": (6, 12)}
DEFAULT_KEEP, DEFAULT_FOCUS = (4, 10), (8, 14)
SHORT = {"strength": "gym", "mobility": "stretch", "endurance": "cardio"}
# Training-science limits a plan must keep (zones as in the prompt: 4 hard, 5 very hard / VO2max).
MAX_HARD_PER_WEEK = 2        # interval or tempo sessions plus own activities marked hard
MAX_HARD_SESSION_MINUTES = 75  # a session with zone 4-5 work, warm-up and cool-down included
MAX_ZONE5_WORK_MINUTES = 30    # VO2max intervals add up to about 12-30 min of work
LEGS = {"Quads", "Hamstrings", "Glutes"}  # "legs" means all three: a focus on one is a focus on the three
STRETCH_ON_OFF_DAY_MINUTES = 20  # a short stretch is fine on a day marked "off"
OVER_TIME_MINUTES = 15           # a day may run this much over the time the user gave
MAX_DAY_MINUTES = 240            # no day gets more than this, limit or not
JOB_TIMEOUT_MINUTES = 12


def takes_weight(e: Exercise) -> bool:
    return e.kind == "strength" and (e.equipment in LOADABLE or e.equipment.endswith(" machine"))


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


def catalogue(db: Session, missing: set[str]) -> str:
    """The library, compact: exercise ids grouped by main muscle, the equipment in brackets (none = bodyweight),
    without what the gym lacks. Ids are readable names, so the name column is left out: it halves the tokens."""
    groups: dict[tuple[str, str], list[str]] = {}
    # "sample": rows left by the old demo week or written by the test fixture, not real library entries
    for e in db.scalars(select(Exercise).where(Exercise.source != "sample").order_by(Exercise.slug)):
        if e.equipment in missing:
            continue
        muscle = (e.primary_muscles or ["other"])[0].lower()
        groups.setdefault((e.kind, muscle), []).append(f"{e.slug} ({e.equipment.lower()})" if e.equipment else e.slug)
    out = []
    for kind, title in (("strength", "STRENGTH, by main muscle: id (equipment; none = bodyweight)"),
                        ("mobility", "MOBILITY AND STRETCHING, by main muscle")):
        out.append(title)
        out += [f"{m}: {', '.join(ids)}" for (k, m), ids in sorted(groups.items()) if k == kind]
        out.append("")
    return "\n".join(out).strip()


def _session_brief(s: PlannedSession) -> dict[str, Any]:
    out: dict[str, Any] = {"date": s.date.isoformat(), "kind": s.kind, "title": s.title, "minutes": s.minutes,
                           "status": s.status}
    if s.sport:
        out["sport"] = s.sport
    if s.content.get("exercises"):
        out["exercises"] = [{"exercise": x["id"], "sets": x.get("sets"), "reps": x.get("reps"),
                             "weight_kg": x.get("weight")} for x in s.content["exercises"]]
    if s.content.get("steps"):
        out["steps"] = [{"zone": x.get("zone"), "minutes": x.get("minutes")} for x in s.content["steps"]]
    return out


def build_request(db: Session, user: User, week_start: dt.date, today: dt.date, note: str = "") -> tuple[str, list[dt.date]]:
    """The planning request as JSON text, and the days it asks for."""
    from app.services.plan import week_sessions

    days = window(week_start, today)
    p = profile_svc.get_profile(db, user)
    avail = (p.availability if p else {}) or {}
    gym, missing = _missing_equipment(db, user)
    this_week = week_sessions(db, user, week_start)
    before = week_sessions(db, user, week_start - dt.timedelta(weeks=1))
    lifts = last_lifts(db, user)
    body = {
        "task": "Plan the training for the days in 'plan_days' with one propose_week_plan call "
                f"(week_start {week_start.isoformat()}, confirm true). List every day of 'plan_days'; "
                "a rest day is a day with an empty sessions list.",
        "week_start": week_start.isoformat(),
        "plan_days": [{"date": d.isoformat(), "weekday": fmt.wd(d),
                       "available": bool(avail.get(fmt.wd(d), {}).get("on")),
                       **({"max_minutes": m} if (m := int(avail.get(fmt.wd(d), {}).get("minutes") or 0)) else {}),
                       "own_activities": [{k: v for k, v in a.items() if k != "id" and v not in ("", [])}
                                          for a in own_on(db, user, d)]} for d in days],
        "already_done_or_started_this_week": [_session_brief(s) for s in this_week
                                              if s.status == "done" or _started(db, s)],
        "last_week": [_session_brief(s) for s in before],
        "last_logged_sets": {slug: {"date": v["date"].isoformat(), "sets": last_text(v["sets"], body_weight.share(slug) > 0)}
                             for slug, v in lifts.items()},
        "gym": {"name": gym.name if gym else "", "missing_equipment": sorted(missing)},
        "note_from_user": note,
        "exercise_library": catalogue(db, missing),
    }
    return json.dumps(body, ensure_ascii=False), days


def _started(db: Session, s: PlannedSession) -> bool:
    return bool(db.scalar(select(func.count()).select_from(SetLog).where(SetLog.session_id == s.id))) or bool(
        db.scalar(select(func.count()).select_from(SessionResult).where(SessionResult.session_id == s.id)))


# ---- checking a proposed plan --------------------------------------------------------------------
def hold_text(sets: int, seconds: int | None, reps: int | None) -> str:
    return f"{sets} × {seconds} s" if seconds else f"{sets} × {reps}"


def exercise_entry(db: Session, e: Exercise, x: Any, lifts: dict[str, dict[str, Any]], missing: set[str],
                   gym_name: str = "the gym") -> dict[str, Any]:
    """One planned exercise in the shape the session screen reads. Raises ToolRejected with the reason."""
    if e.equipment and e.equipment in missing:
        raise ToolRejected(f"{e.slug} needs {e.equipment.lower()}, which {gym_name} lacks.")
    if e.kind == "mobility" or x.hold_seconds:
        return {"id": e.slug, "sets": x.sets, "hold": hold_text(x.sets, x.hold_seconds, x.reps),
                **({"seconds": x.hold_seconds} if x.hold_seconds else {"reps": x.reps}), "why": x.why.strip()}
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
    if must_list and (gaps := [d for d in must_list if d not in listed]):
        problems.append("List every day you were asked to plan; missing: " + ", ".join(d.isoformat() for d in gaps)
                        + " (a rest day has an empty sessions list).")
    slugs = {x.exercise for d in args.days for s in d.sessions for x in (s.exercises or [])}
    library = {e.slug: e for e in db.scalars(select(Exercise).where(Exercise.slug.in_(slugs)))} if slugs else {}
    all_slugs: list[str] | None = None
    out: list[dict[str, Any]] = []
    for d in sorted(args.days, key=lambda d: d.date):
        if d.date < today:
            if d.sessions:
                problems.append(f"{d.date} is in the past; plan from {today} on.")
            continue
        day = avail.get(fmt.wd(d.date), {})
        if avail and d.sessions:
            total = sum(s.minutes for s in d.sessions)
            if not day.get("on"):
                if any(s.kind != "mobility" for s in d.sessions) or total > STRETCH_ON_OFF_DAY_MINUTES:
                    problems.append(f"{d.date} ({fmt.wd(d.date)}) is not a training day for this user: "
                                    f"only a stretch of up to {STRETCH_ON_OFF_DAY_MINUTES} min fits there.")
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
            row["content"] = {"exercises": entries}
            out.append(row)
    problems += week_rules(db, user, args.week_start, out, listed, getattr(args, "limits", None), today)
    if not problems and must_list and not out:
        problems.append("The plan has no session at all. Plan at least the days the user can train.")
    if problems:
        raise ToolRejected("The plan was not saved. Fix this and call propose_week_plan again:\n- " + "\n- ".join(problems[:10]))
    return out


def _hard(steps: list[dict[str, Any]]) -> bool:
    """Interval or tempo work: a main-part step in zone 4 or 5."""
    return any((st.get("zone") or 0) >= 4 and st.get("kind") not in ("warmup", "cooldown") for st in steps)


def _intensity_problems(r: dict[str, Any]) -> list[str]:
    """One endurance session: a hard session stays short, a long one stays easy, and the title says what it is."""
    steps, title, when = r["content"].get("steps", []), r["title"].lower(), f"{r['date']} {r['title']!r}"
    zone5 = sum(st["minutes"] for st in steps if st.get("zone") == 5 and st.get("kind") not in ("warmup", "cooldown"))
    out = []
    if _hard(steps) and r["minutes"] > MAX_HARD_SESSION_MINUTES:
        out.append(f"{when} has zone 4-5 work and lasts {r['minutes']} min: an interval session lasts at most "
                   f"{MAX_HARD_SESSION_MINUTES} min with warm-up and cool-down. Make a long session easy (zone 1-2, "
                   "call it an endurance or Z2 session) and keep the intervals for a short one.")
    if zone5 > MAX_ZONE5_WORK_MINUTES:
        out.append(f"{when} has {zone5} min in zone 5: VO2max work adds up to about 12-{MAX_ZONE5_WORK_MINUTES} min.")
    if ("vo2" in title and not zone5) or (any(w in title for w in ("interval", "hiit", "threshold", "tempo"))
                                          and not _hard(steps)):
        out.append(f"{when}: the title promises hard work the steps do not have. Name it after what it is "
                   "(an easy or long session is 'Endurance' or 'Z2').")
    return out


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
    """Rules for the whole week: the proposed sessions plus what stays (done, started or on days not listed)."""
    kept = [{"date": s.date, "kind": s.kind, "title": s.title, "minutes": s.minutes, "content": s.content or {}}
            for s in db.scalars(select(PlannedSession).where(
                PlannedSession.user_id == user.id, PlannedSession.status != "moved",
                PlannedSession.date >= week_start, PlannedSession.date < week_start + dt.timedelta(days=7)))
            if s.date not in listed or s.status != "planned" or _started(db, s)]
    week = rows + kept
    problems = [p for r in rows if r["kind"] == "endurance" for p in _intensity_problems(r)]

    hard: dict[dt.date, list[str]] = {}
    for r in week:
        if r["kind"] == "endurance" and _hard(r["content"].get("steps", [])):
            hard.setdefault(r["date"], []).append(r["title"])
    for i in range(7):
        d = week_start + dt.timedelta(days=i)
        for a in own_on(db, user, d):
            if a["intensity"] == "hard":
                hard.setdefault(d, []).append(f"{a['title']} (own activity)")
    if len(hard) > MAX_HARD_PER_WEEK:
        problems.append(f"{len(hard)} hard days this week ({'; '.join(f'{d}: ' + ', '.join(t) for d, t in sorted(hard.items()))}). "
                        f"At most {MAX_HARD_PER_WEEK} sessions a week may have zone 4-5 work (hard own activities count); "
                        "make the others easy zone 1-2 sessions.")
    for d in sorted(hard):
        if d + dt.timedelta(days=1) in hard:
            nxt = d + dt.timedelta(days=1)
            problems.append(f"Hard days back to back: {d} ({', '.join(hard[d])}) and {nxt} ({', '.join(hard[nxt])}). "
                            "Leave at least one easier day between hard sessions.")

    sets = _sets_by_group(db, week)
    quads, hams = sets.get("Quads", 0), sets.get("Hamstrings", 0)
    if quads >= 4 and hams * 2 < quads:
        problems.append(f"The week has {quads} quad sets but only {hams} hamstring sets. Keep the legs balanced: "
                        "at least half as many hamstring sets as quad sets (Romanian deadlift, leg curl, hip hinge); "
                        "cyclists need the hamstrings and glutes too.")
    if limits is not None:
        problems += limit_problems(db, user, week_start, rows, week, hard, limits, today or clock.today())
    return problems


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

    for rule in limits.day_rules:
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
        old = [s.title for s in current if s.date == d.date and s.status == "planned" and not _started(db, s)]
        new = [r["title"] for r in rows if r["date"] == d.date]
        if old != new:
            out.append({"day": f"{fmt.wd(d.date)} {d.date.day}", "from": ", ".join(old) or "Rest",
                        "to": ", ".join(new) or "Rest"})
    return out


# ---- saving ---------------------------------------------------------------------------------------
def save_plan(db: Session, user: User, args: Any, rows: list[dict[str, Any]], today: dt.date) -> dict[str, Any]:
    """Replace the not-yet-started sessions on the listed days with the checked ones."""
    now = clock.now()
    days = [d.date for d in args.days if d.date >= today]
    keep_ids = []
    for s in db.scalars(select(PlannedSession).where(PlannedSession.user_id == user.id, PlannedSession.date.in_(days))):
        if s.status == "planned" and not _started(db, s):
            db.delete(s)
        else:
            keep_ids.append(s.id)
    db.flush()
    week = db.scalar(select(PlanWeek).where(PlanWeek.user_id == user.id, PlanWeek.week_start == args.week_start))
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
    # With an agreed approach, what was understood and the focus groups come from it, not from each plan.
    if args.understood and not p.approach:
        p.items = [{"label": x.strip()} for x in args.understood if x.strip()]
    if (args.focus_groups is not None and not p.approach) or not p.muscle_targets:
        p.muscle_targets = muscle_targets(list(args.focus_groups or []))
    week.updated_at = now  # newer than the profile's last change: not out of date
    db.commit()
    return {"saved": True, "sessions": len(rows), "week_start": args.week_start.isoformat()}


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


def generate(db: Session, user: User, week_start: dt.date, note: str = "") -> dict[str, Any]:
    """Ask the coach for the plan of one week (from today on) and save it once it passes every check."""
    today = clock.today()
    if not ready(db, user):
        raise coach_ai.AiUnavailable("Tell the app your goal and your training days first (Me > Your goal, Your week).")
    request, days = build_request(db, user, week_start, today, note)
    if not days:
        raise coach_ai.AiUnavailable("That week is over.")
    saved: dict[str, Any] = {}

    def propose(a: Any) -> dict[str, Any]:
        if a.week_start != week_start:
            raise ToolRejected(f"week_start must be {week_start.isoformat()}.")
        if a.limits is None:
            raise ToolRejected("Fill 'limits' from the user's words (rest days a week, a gentle start, dated days off; "
                               "empty values if they said nothing) and call propose_week_plan again.")
        rows = check_plan(db, user, a, today, must_list=days)
        saved.update(save_plan(db, user, a, rows, today))
        return saved

    coach_ai._run(db, user, "plan_week", request, {"propose_week_plan": propose}, system=planner.load_prompt("plan_week"),
                  timeout=get_settings().ai_plan_timeout_seconds, tools=tool_defs(["propose_week_plan"]), max_rounds=5,
                  max_invalid_rounds=4, max_tokens=32000, stop_after=frozenset({"propose_week_plan"}))
    if not saved:
        raise coach_ai.AiUnavailable("The coach answered without a plan, so nothing was saved. Try again.")
    return saved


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
    return {"id": j.id, "status": j.status, "message": j.message, "weekStart": j.data.get("week_start", "")}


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
    j = Job(user_id=user.id, kind="plan_week", status="running", message="The coach is planning your week…",
            created_at=now or clock.now(), data={"week_start": week_start.isoformat(), "note": note})
    db.add(j)
    db.commit()
    return job_view(db, user), j.id  # type: ignore[return-value]


def run_job(job_id: int) -> None:
    """Runs after the response, in its own database session. Never raises."""
    from app.db import SessionLocal

    with SessionLocal() as db:
        j = db.get(Job, job_id)
        user = db.get(User, j.user_id) if j else None
        if j is None or user is None:
            return
        try:
            result = generate(db, user, dt.date.fromisoformat(j.data["week_start"]), j.data.get("note", ""))
            j.status, j.message = "done", f"Your plan is ready: {result['sessions']} sessions."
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
    """Worker pass: plan this week if it has no plan yet, and next week from Sunday afternoon on.
    Returns the week it planned (ISO date) or None. A failed attempt is not repeated for six hours."""
    now = now or clock.now()
    today = now.date()
    if not coach_ai.ai_on(db, user) or not ready(db, user):
        return None
    from app.services import approach
    if approach.pending(db, user) is not None:
        return None  # the coach's suggestion waits for the user's answer: no plan over their head
    cur = clock.monday(today)
    wanted = [cur] + ([cur + dt.timedelta(weeks=1)] if today.weekday() == 6 and now.hour >= 16 else [])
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
