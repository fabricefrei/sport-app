"""Test fixture: fill a user with a realistic training week (training_week.json next to this file).
All dates are shifted by whole weeks so the fixture's week (7 - 13 Dec 2026) becomes the current week.

Test-only, never part of the app or its images. For screenshots of a filled app, run it against a dev
database from backend/:  DATABASE_URL=... .venv/bin/python -m tests.fixtures.training_week <username>"""
import datetime as dt
import json
import re
from pathlib import Path
from typing import Any

from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from app.config import get_settings
from app.models import (
    Activity, AiCall, CoachMessage, Exercise, FocusNote, Gym, GymMissingEquipment, Integration, Metric,
    OwnActivity, PlannedSession, PlanWeek, Profile, Program, SessionResult, SetLog, User,
)
from app.services import clock, fmt
from app.services.start_over import PER_USER_TABLES

SAMPLE_FILE = Path(__file__).with_name("training_week.json")
SAMPLE_MONDAY = dt.date(2026, 12, 7)  # first day of the sample's current week
SAMPLE_YEAR = 2026
STATUS = {"Connected": "connected", "Running": "running", "Not connected": "off"}


def pin_today(monkeypatch) -> dt.date:
    """Make it noon on the Saturday of the current week: the fixture's open gym session is on that day. The clock is set,
    not only the day: with the two apart a test passes on some weekdays only."""
    real = clock.now
    day = clock.monday(clock.today()) + dt.timedelta(days=5)
    ahead = clock.at(day, 12) - real()
    monkeypatch.setattr(clock, "now", lambda: real() + ahead)  # it goes on running: what is logged later is later
    monkeypatch.setattr(clock, "today", lambda: day)
    return day


def _day(text: str) -> dt.date:
    """'12 Dec' or 'Thu 10 Dec' -> date in the sample year (not yet shifted)."""
    m = re.search(r"(\d{1,2}) ([A-Z][a-z]{2})", text)
    assert m, text
    return dt.date(SAMPLE_YEAR, fmt.MONTHS.index(m.group(2)) + 1, int(m.group(1)))


def _minutes_from_slot(slot: str, on: bool) -> int:
    if not on:
        return 0
    if m := re.search(r"(\d+) min", slot):
        return int(m.group(1))
    if m := re.search(r"(\d+) h", slot):
        return int(m.group(1)) * 60
    return 0


def _parse_detail(detail: str) -> dict[str, Any]:
    """'8.9 km · 47:12 · HR 148 avg' / '56 min · 17 sets · 5.1 t' -> stored fields."""
    out: dict[str, Any] = {"metrics": {}}
    metrics = out["metrics"]
    for token in (t.strip() for t in detail.split("·")):
        if m := re.fullmatch(r"([\d.]+) km", token):
            out["distance_km"] = float(m.group(1))
        elif m := re.fullmatch(r"(\d+):(\d\d)", token):
            a, b = int(m.group(1)), int(m.group(2))
            metrics["duration_s"] = a * 60 + b if a >= 10 else a * 3600 + b * 60  # mm:ss under 1 h, else h:mm
        elif m := re.fullmatch(r"(\d+) W", token):
            metrics["avg_power"] = int(m.group(1))
        elif m := re.fullmatch(r"HR (\d+)(?: avg)?", token):
            metrics["avg_hr"] = int(m.group(1))
        elif m := re.fullmatch(r"(\d+) min", token):
            metrics["duration_s"] = int(m.group(1)) * 60
        elif m := re.fullmatch(r"(\d+) sets", token):
            metrics["sets"] = int(m.group(1))
        elif m := re.fullmatch(r"([\d.]+) t", token):
            metrics["volume_kg"] = float(m.group(1)) * 1000
    return out


def _clock_to_s(text: str) -> int:
    a, b = text.split(":")
    return int(a) * 60 + int(b)


def fill_week(db: Session, user: User, today: dt.date | None = None, path: Path | None = None) -> None:
    """Replace the user's training data with the fixture week. Exercises are upserted by slug (source \"sample\",
    which planning never offers)."""
    data = json.loads((path or SAMPLE_FILE).read_text(encoding="utf-8"))
    today = today or clock.today()
    cur = clock.monday(today)
    delta = cur - SAMPLE_MONDAY
    nxt = cur + dt.timedelta(weeks=1)
    ref = cur + dt.timedelta(days=3)  # latest measurements: the sample's Thursday

    for model in PER_USER_TABLES:
        db.execute(delete(model).where(model.user_id == user.id))
    db.flush()

    # --- exercises (shared library) ---
    names: dict[str, str] = {}
    held: dict[str, str] = {}  # stretches and holds, logged in seconds: slug -> kind of the session
    for s in data["sessions"].values():
        for x in s["exercises"]:
            names[x["id"]] = x["name"]
            if "hold" in x:
                held[x["id"]] = s.get("kind", "mobility")
    for slug, m in data["exerciseMedia"].items():
        names[slug] = m["name"]
    for slug, name in names.items():
        e = db.get(Exercise, slug) or Exercise(slug=slug, source="sample")
        e.name = name
        if slug in held and e.source == "sample":
            e.kind = "strength" if held[slug] == "strength" else "mobility"
            e.category, e.logging = ("hold" if e.kind == "strength" else "stretch"), "seconds"
        info, media = data["exercises"].get(slug), data["exerciseMedia"].get(slug)
        if info:
            e.muscles, e.what, e.how = info["muscles"], info["what"], info["how"]
            e.mistakes, e.easier, e.harder = info["mistakes"], info["easier"], info["harder"]
        if media:
            e.primary_muscles, e.secondary_muscles = media["primary"], media["secondary"]
            e.instructions = media["instructions"]
        db.add(e)
    db.flush()

    # --- profile, focus notes, own activities ---
    prof = data["profile"]
    db.add(Profile(
        user_id=user.id, statement=prof["statement"], items=prof["parsed"], constraints=[],
        availability={a["day"]: {"on": a["on"], "slot": a["slot"], "minutes": _minutes_from_slot(a["slot"], a["on"])}
                      for a in data["availability"]},
        muscle_targets=[{"label": m["label"], "min": m["min"], "max": m["max"], **({"focus": True} if m.get("focus") else {})}
                        for m in data["progressGoals"]["muscles"]],
    ))
    for n in prof["focusNotes"]:
        db.add(FocusNote(user_id=user.id, kind=n["kind"], text=n["text"], since=_day(n["since"]) + delta,
                         effect=n["effect"]))
    for a in prof["ownActivities"]:
        if a["when"].startswith("Once"):
            schedule: dict[str, Any] = {"type": "once", "date": (_day(a["when"]) + delta).isoformat()}
        else:
            day, time = re.fullmatch(r"Every (\w+) (\d\d:\d\d)", a["when"]).groups()  # type: ignore[union-attr]
            schedule = {"type": "weekly", "days": [day[:3]], "time": time}
        db.add(OwnActivity(user_id=user.id, title=a["title"], schedule=schedule, minutes=a["minutes"],
                           intensity=a["intensity"].lower(), loads=[x.strip().lower() for x in a["loads"].split(",")]))

    # --- gyms ---
    gyms: dict[str, Gym] = {}
    for g in data["gyms"]:
        gym = Gym(user_id=user.id, name=g["name"], note=g["note"], active=g["active"])
        db.add(gym)
        db.flush()
        gyms[g["name"]] = gym
        for item in g["missing"]:
            db.add(GymMissingEquipment(user_id=user.id, gym_id=gym.id, item=item))
    active_gym = next((g for g in gyms.values() if g.active), None)

    # --- plan: this week, next week ---
    w = data["week"]
    db.add(PlanWeek(user_id=user.id, week_start=cur, label=fmt.week_range(cur), split=w["split"],
                    split_reason=w["splitWhy"]))
    db.add(PlanWeek(user_id=user.id, week_start=nxt, label=fmt.week_range(nxt)))
    template = data["sessions"]["gym-full"]["exercises"]

    def add_session(slug: str, day: dt.date, kind: str, title: str, minutes: int, status: str,
                    content: dict[str, Any], summary: str = "", sport: str = "", gym: Gym | None = None,
                    moved_from: dt.date | None = None) -> PlannedSession:
        s = PlannedSession(user_id=user.id, slug=slug, date=day, kind=kind, sport=sport, title=title,
                           minutes=minutes, gym_id=gym.id if gym else None, summary=summary, status=status,
                           content=content, moved_from=moved_from)
        db.add(s)
        db.flush()
        return s

    def add_set_logs(s: PlannedSession) -> None:
        when = clock.at(s.date, 18, 0)
        for x in template:
            for n in range(1, x["sets"] + 1):
                db.add(SetLog(user_id=user.id, session_id=s.id, planned_exercise_slug=x["id"], exercise_slug=x["id"],
                              set_number=n, weight=max(x["weight"] - 2.5, 0), reps=x["reps"],
                              done_at=when + dt.timedelta(minutes=2 * n)))
            when += dt.timedelta(minutes=10)

    def strip(x: dict[str, Any]) -> dict[str, Any]:
        return {k: v for k, v in x.items() if k != "name"}  # the name comes from the library

    this_week: list[PlannedSession] = []
    for day_entry in w["days"]:
        day = cur + dt.timedelta(days=fmt.WEEKDAYS.index(day_entry["day"]))
        for sx in day_entry["sessions"]:
            detail, workout = data["sessions"].get(sx["id"]), data["workouts"].get(sx["id"])
            content: dict[str, Any] = {k: sx[k] for k in ("garmin", "fixed", "note") if k in sx}
            moved_from = None
            gym = None
            if detail:
                content["exercises"] = [strip(x) for x in detail["exercises"]]
                if m := re.search(r"moved from (\w+)", detail["day"]):
                    moved_from = cur + dt.timedelta(days=fmt.WEEKDAYS_LONG.index(m.group(1)))
                gym = gyms.get(detail.get("gym", ""))
            elif sx["kind"] == "strength":
                content["exercises"] = [strip(x) for x in template]  # filler so the session opens
                gym = active_gym
            if workout:
                content |= {k: workout[k] for k in ("device", "deviceStatus", "steps", "notes") if k in workout}
            status = "planned" if sx["status"] == "today" else sx["status"]
            s = add_session(sx["id"], day, sx["kind"], sx["title"], sx["minutes"], status, content,
                            summary=(detail or workout or {}).get("summary", ""),
                            sport=workout["sport"].lower() if workout else "", gym=gym, moved_from=moved_from)
            this_week.append(s)
            if sx["kind"] == "strength" and status == "done":
                add_set_logs(s)
    # --- the program this week comes from (week 3 of 6) ---
    def hold(x: dict[str, Any]) -> int:
        m = re.search(r"(\d+) s", x.get("hold", ""))
        return int(m.group(1)) if m else 30

    workouts = []
    for s in this_week:
        if s.kind not in ("strength", "mobility", "endurance") or s.slug == "gym-full":
            continue
        wk: dict[str, Any] = {"day": fmt.wd(s.date).lower(), "kind": s.kind, "title": s.title, "minutes": s.minutes,
                             "summary": s.summary, "sport": s.sport or None, "exercises": None, "steps": None,
                             "notes": s.content.get("notes")}
        if s.kind == "endurance":
            wk["steps"] = s.content.get("steps", [])
        else:
            wk["exercises"] = [{"exercise": x["id"], "sets": x.get("sets") or 2, "why": x.get("why", ""),
                               **({"hold_seconds": hold(x), "reps": None} if "hold" in x else
                                  {"reps": x.get("reps"), "hold_seconds": None})} for x in s.content.get("exercises", [])]
        workouts.append(wk)
    db.add(Program(user_id=user.id, status="active", name="Base and VO2max", starts_on=cur - dt.timedelta(weeks=2), weeks=6,
                   targets={"squat": {"weight": 82.5, "reps": 6, "why": "All sets were solid."}}, data={
                       "name": "Base and VO2max", "weeks": 6, "summary": "Health first: more VO2max, strength kept.",
                       "goals": [{"goal": "Raise VO2max", "measure": "VO2max from 44 to 46"},
                                 {"goal": "Keep strength", "measure": "Squat 4 × 6 at 82.5 kg or more"}],
                       "split": w["split"], "split_reason": w["splitWhy"],
                       "progression": "Weights rise when all reps are done; intervals grow from 4 to 5 × 4 min in week 3.",
                       "workouts": workouts, "rest_days_per_week": 1, "ramp_up": False,
                       "exceptions": [{"date": (cur + dt.timedelta(days=9)).isoformat(), "allow": "nothing", "why": "trip"}],
                       "understood": None, "focus_groups": None}))

    counts: dict[str, int] = {}
    for item in data["nextWeek"]:
        key = item["day"].lower()
        counts[key] = counts.get(key, 0) + 1
        add_session(f"next-{key}-{counts[key]}", nxt + dt.timedelta(days=fmt.WEEKDAYS.index(item["day"])),
                    item["kind"], item["title"], 0, "planned", {})

    # --- recorded activities (this week and last), matched to sessions ---
    actual = data["workouts"]["run-vo2"]["actual"]
    for week_no, week in enumerate(data["activityWeeks"]):
        start = cur - dt.timedelta(weeks=week_no)
        for n, item in enumerate(week["items"]):
            day = start + dt.timedelta(days=fmt.WEEKDAYS.index(item["when"]))
            parsed = _parse_detail(item["detail"])
            metrics = parsed["metrics"]
            if item["source"] != "App":
                metrics["device"] = item["source"]
            if "href" in item:  # the sample's one fully recorded workout
                stats = {x["label"]: x["value"] for x in actual["stats"]}
                parsed["distance_km"] = float(stats["Distance"].split()[0])
                metrics |= {"duration_s": _clock_to_s(stats["Time"]), "avg_hr": int(stats["Avg heart rate"]),
                            "zone5_s": _clock_to_s(stats["Time in zone 5"]), "sport": "running",
                            "curve": {"step_s": 60, "hr": actual["hr"]},  # one point a minute is enough here
                            "hr_zone_floors": [100, 125, 142, 152, 162], "coach": actual["coach"]}
            session = None
            if item["matched"]:
                session = next((s for s in this_week if s.date == day and s.title == item["title"]), None)
                if session is None:
                    minutes = round(metrics.get("duration_s", 0) / 60)
                    strength = item["kind"] == "strength"
                    session = add_session(
                        f"past-{week_no}-{n}", day, item["kind"], item["title"], minutes, "done",
                        {"exercises": [strip(x) for x in template]} if strength else {},
                        gym=active_gym if strength else None)
                    if item["kind"] == "strength":
                        add_set_logs(session)
            db.add(Activity(
                user_id=user.id, kind=item["kind"], title=item["title"], start=clock.at(day, 18, 0),
                minutes=round(metrics.get("duration_s", 0) / 60), distance_km=parsed.get("distance_km"),
                metrics=metrics, source="manual" if item["source"] == "App" else "garmin",
                matched_session_id=session.id if session else None))

    # --- result of the gym session ---
    res = data["sessionResults"]["gym-full"]
    gym_full = next(s for s in this_week if s.slug == "gym-full")
    start_at = clock.at(gym_full.date, 17, 30)
    seconds = int(re.match(r"(\d+)", res["duration"]).group(1)) * 60  # type: ignore[union-attr]
    db.add(SessionResult(
        user_id=user.id, session_id=gym_full.id, started_at=start_at, finished_at=start_at + dt.timedelta(seconds=seconds),
        duration_seconds=seconds, volume=float(res["volume"].split()[0]) * 1000, highlights=res["highlights"],
        coach_note=res["coachNote"]))

    # --- metrics ---
    def metric(name: str, value: float, on: dt.date) -> None:
        db.add(Metric(user_id=user.id, metric=name, value=value, measured_on=on, source="seed"))

    weeks_back = {"ftp": 10, "vo2": 6, "strength": 8}
    for name, g in zip(("ftp", "vo2max", "strength_score"), data["progressGoals"]["goals"], strict=True):
        now_v, change = float(g["value"]), float(re.search(r"[-+]?\d+(?:\.\d+)?", g["change"]).group())  # type: ignore[union-attr]
        metric(name, now_v - change, ref - dt.timedelta(weeks=weeks_back[g["id"]]))
        metric(name, now_v, ref)
    for h in data["exercises"]["squat"]["history"]:
        metric("e1rm:squat", h["e1rm"], _day(h["label"]) + delta)
    pace = data["progress"]["aerobic"]
    now_pace = _clock_to_s(pace["value"].split()[0])
    metric("easy_pace", now_pace + int(re.search(r"(\d+) s", pace["note"]).group(1)), ref - dt.timedelta(weeks=10))  # type: ignore[union-attr]
    metric("easy_pace", now_pace, ref)

    # --- integrations and devices ---
    for i in data["integrations"]:
        row = Integration(user_id=user.id, kind=i["id"], status=STATUS[i["status"]], detail=i["detail"])
        if i["id"] == "garmin":
            row.data = {"devices": [
                {"name": d["name"], "role": d["role"],
                 "last_sync": clock.at(today, *map(int, re.search(r"(\d\d):(\d\d)", d["status"]).groups())).isoformat()}  # type: ignore[union-attr]
                for d in data["devices"]]}
        db.add(row)

    # --- coach: conversation, proposals, weekly review, one recorded AI call ---
    for m in data["coachConversation"]:
        db.add(CoachMessage(user_id=user.id, role="user" if m["from"] == "user" else "coach", text=m["text"]))
    p = data["activityProposal"]
    db.add(CoachMessage(user_id=user.id, role="coach", text=p["intro"],
                        payload={"kind": "activity_proposal", "changes": p["changes"]}))
    db.add(CoachMessage(user_id=user.id, role="coach", text="Weekly check",
                        payload={"kind": "weekly_review", "date": cur.isoformat(), "points": data["progress"]["review"]["points"]}))
    db.add(AiCall(user_id=user.id, provider="anthropic", model=get_settings().ai_model, purpose="checkin",
                  outcome="ok", sent_summary=data["coachView"]["sample"], created_at=min(clock.at(today, 7, 2), clock.now())))
    db.commit()


def main(argv: list[str] | None = None) -> int:
    import argparse
    import sys

    from app.db import SessionLocal

    parser = argparse.ArgumentParser(description="Fill an existing user with the test week (replaces their data)")
    parser.add_argument("username")
    args = parser.parse_args(argv)
    with SessionLocal() as db:
        user = db.scalar(select(User).where(User.username == args.username.lower()))
        if user is None:
            print(f"No user {args.username}; create it first", file=sys.stderr)
            return 1
        fill_week(db, user)
    print(f"Filled {args.username} with the test week")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
