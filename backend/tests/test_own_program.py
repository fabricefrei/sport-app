"""A program the user writes themselves (PUT /api/program): saved without AI, weeks planned from it, changeable
again (also a coach's program), and checked: known exercises the user may see, content that fits the kind."""
from tests.test_read_endpoints import demo  # noqa: F401  (fixture)
from tests.test_write_endpoints import login_other

PROGRAM = {
    "name": "My winter block", "weeks": 6, "goals": ["Keep strength, more endurance"],
    "workouts": [
        {"day": "mon", "kind": "strength", "title": "Legs", "minutes": 45,
         "exercises": [{"id": "squat", "sets": 3, "reps": 8}]},
        {"day": "wed", "kind": "endurance", "title": "Easy ride", "minutes": 60, "sport": "ride",
         "steps": [{"kind": "work", "zone": 2, "minutes": 60}]},
        {"day": "sun", "kind": "mobility", "title": "", "minutes": 15,
         "exercises": [{"id": "hipflexor", "sets": 2, "seconds": 45}]},
    ],
}


def test_write_a_program_and_change_it(demo):
    r = demo.put("/api/program", json=PROGRAM)
    assert r.status_code == 200, r.text
    view = r.json()["program"]
    assert view["name"] == "My winter block"
    draft = demo.get("/api/program/draft").json()["program"]
    assert draft["byYou"] is True and draft["weeks"] == 6 and draft["goals"] == ["Keep strength, more endurance"]
    days = {w["day"]: w for w in draft["workouts"]}
    assert days["mon"]["exercises"][0] == {"id": "squat", "name": days["mon"]["exercises"][0]["name"],
                                           "logging": days["mon"]["exercises"][0]["logging"], "sets": 3, "reps": 8,
                                           "seconds": None}
    assert days["sun"]["title"] == "Stretching" and days["wed"]["steps"] == [{"kind": "work", "minutes": 60, "zone": 2}]

    # the weeks are planned from it, without the coach
    def titles(offset):
        week = demo.get("/api/plan/week", params={"offset": offset}).json()
        return [i.get("title") for d in week["days"] for i in d.get("sessions", [])]

    assert "Legs" in titles(2) and "Easy ride" in titles(2)
    # the trip the program before knew about stays free, and its ride moves to a day that is left
    days = {d["id"]: [s["title"] for s in d["sessions"]] for d in demo.get("/api/plan/week?offset=1").json()["days"]}
    assert "Easy ride" not in days["wed"] and "Easy ride" in titles(1) and "Legs" in days["mon"]

    changed = {**PROGRAM, "workouts": [{**PROGRAM["workouts"][0], "title": "Legs and core"}, *PROGRAM["workouts"][1:]]}
    assert demo.put("/api/program", json=changed).status_code == 200
    assert demo.get("/api/program/draft").json()["program"]["workouts"][0]["title"] == "Legs and core"


def test_bad_programs_are_refused_with_the_reason(demo):
    bad = {**PROGRAM, "workouts": [{**PROGRAM["workouts"][0], "exercises": [{"id": "no-such", "sets": 3, "reps": 8}]}]}
    r = demo.put("/api/program", json=bad)
    assert r.status_code == 422 and "no-such" in r.json()["detail"]
    empty = {**PROGRAM, "workouts": [{**PROGRAM["workouts"][0], "exercises": []}]}
    assert "add at least one exercise" in demo.put("/api/program", json=empty).json()["detail"]
    assert demo.put("/api/program", json={**PROGRAM, "workouts": []}).status_code == 422

    # another user's own exercise is unknown here
    own = demo.post("/api/exercises", json={"name": "Door row", "category": "strength", "logging": "reps",
                                            "primary": ["middle back"]}).json()
    login_other(demo)
    other = {**PROGRAM, "workouts": [{**PROGRAM["workouts"][0], "exercises": [{"id": own["id"], "sets": 3, "reps": 8}]}]}
    assert demo.put("/api/program", json=other).status_code == 422
    assert demo.get("/api/program/draft").json() == {"program": None}


def test_without_the_coach_the_worker_fills_weeks_from_the_own_program(client, make_user):
    """A new user who switched the coach off and wrote a program gets every week planned, no AI, no setup."""
    import datetime as dt

    from sqlalchemy import delete, select

    from app.db import SessionLocal
    from app.models import PlanWeek, User
    from app.services import clock, planning

    make_user("solo", "solo-pw", "Solo")
    assert client.post("/api/auth/login", json={"username": "solo", "password": "solo-pw"}).status_code == 200
    assert client.put("/api/ai/settings", json={"mode": "manual"}).status_code == 200
    with SessionLocal() as db:
        user = db.scalar(select(User).where(User.username == "solo"))
        assert planning.auto_plan(db, user) is None  # no program yet: nothing to fill, and no AI call
    body = {**PROGRAM, "workouts": [{**PROGRAM["workouts"][0], "exercises": [{"id": "barbell-squat", "sets": 3, "reps": 8}]}]}
    with SessionLocal() as db:  # the library entry the program uses
        from app.models import Exercise
        if db.get(Exercise, "barbell-squat") is None:
            db.add(Exercise(slug="barbell-squat", name="Barbell squat", kind="strength", equipment="Barbell",
                            primary_muscles=["quadriceps"], secondary_muscles=[], muscles=["Quadriceps"]))
            db.commit()
    assert client.put("/api/program", json=body).status_code == 200
    with SessionLocal() as db:
        user = db.scalar(select(User).where(User.username == "solo"))
        later = clock.monday(clock.today()) + dt.timedelta(weeks=2)
        db.execute(delete(PlanWeek).where(PlanWeek.user_id == user.id, PlanWeek.week_start == later))
        db.commit()
        assert planning.auto_plan(db, user) is not None
        assert db.scalar(select(PlanWeek).where(PlanWeek.user_id == user.id, PlanWeek.week_start == later))  # filled again


def _editor_body(draft: dict) -> dict:
    """What the editor sends back when nothing was changed in it."""
    return {"name": draft["name"], "weeks": draft["weeks"], "goals": draft["goals"], "workouts": [
        {**{k: w[k] for k in ("day", "kind", "title", "minutes", "sport")},
         "exercises": [{k: x[k] for k in ("id", "sets", "reps", "seconds") if x[k] is not None} for x in w["exercises"]],
         "steps": w["steps"]} for w in draft["workouts"]]}


def test_changing_a_coach_program_keeps_what_the_coach_wrote(demo):
    """One more week must not cost the reasons, the measures of the goals or a day off."""
    from sqlalchemy import select

    from app.db import SessionLocal
    from app.models import Program

    def stored(db):
        return db.scalar(select(Program).where(Program.status == "active", Program.name == "Winter"))

    assert demo.put("/api/program", json={**PROGRAM, "name": "Winter"}).status_code == 200
    coach = {
        "summary": "Endurance first.", "split": "1 gym + 1 ride", "split_reason": "You sit all day.",
        "progression": "2.5 kg more when all sets are done.", "rest_days_per_week": 3, "ramp_up": True,
        "exceptions": [{"date": "2026-12-30", "allow": "nothing", "why": "Trip"}],
        "goals": [{"goal": "Raise VO2max", "measure": "from 44 to 46", "track": "vo2max", "exercise": "", "start": 44, "target": 46},
                  {"goal": "Keep the squat", "measure": "82.5 kg", "track": "exercise", "exercise": "squat", "start": 95, "target": 95},
                  {"goal": "Move better", "measure": "", "track": "", "exercise": "", "start": None, "target": None}]}
    with SessionLocal() as db:
        p = stored(db)
        legs, ride, stretch = p.data["workouts"]
        legs = {**legs, "summary": "Strong legs for the bike.", "exercises": [
            {**legs["exercises"][0], "sets": 3, "reps": 5, "reps_per_set": [5, 8, 8], "why": "Legs for climbing."}]}
        ride = {**ride, "summary": "Easy base.", "notes": ["Eat before."], "steps": [
            {"kind": "work", "zone": 2, "minutes": 60, "label": "60 min easy", "target": "you can still talk"}]}
        p.data = {**p.data, **coach, "workouts": [legs, ride, stretch]}
        db.commit()

    body = _editor_body(demo.get("/api/program/draft").json()["program"])
    assert body["goals"] == ["Raise VO2max", "Keep the squat", "Move better"]
    assert demo.put("/api/program", json={**body, "weeks": 7}).status_code == 200
    with SessionLocal() as db:
        p = stored(db)
        assert p.weeks == 7
        assert {k: p.data[k] for k in coach} == coach
        assert [w["summary"] for w in p.data["workouts"]][:2] == ["Strong legs for the bike.", "Easy base."]
        x = p.data["workouts"][0]["exercises"][0]
        assert (x["why"], x["reps_per_set"]) == ("Legs for climbing.", [5, 8, 8])
        assert p.data["workouts"][1]["notes"] == ["Eat before."]
        assert p.data["workouts"][1]["steps"][0]["target"] == "you can still talk"

    # what the user does change wins: a goal reworded, one removed, other reps, a longer ride, no stretching
    legs, ride, _ = body["workouts"]
    changed = {**body, "goals": ["Raise VO2max", "Keep my legs"], "workouts": [
        {**legs, "day": "tue", "exercises": [{"id": "squat", "sets": 3, "reps": 10}]},
        {**ride, "steps": [{**ride["steps"][0], "minutes": 90}]}]}
    assert demo.put("/api/program", json=changed).status_code == 200
    with SessionLocal() as db:
        d = stored(db).data
        assert [(g["goal"], g["target"]) for g in d["goals"]] == [("Raise VO2max", 46), ("Keep my legs", None)]
        assert d["split"] == "1 gym, 1 endurance" and d["split_reason"] == "You changed the week. Before: You sit all day."
        x = d["workouts"][0]["exercises"][0]
        assert (x["reps"], x["reps_per_set"], x["why"]) == (10, None, "Legs for climbing.")
        step = d["workouts"][1]["steps"][0]
        assert (step["label"], step["target"]) == (None, "you can still talk")  # the label named the old length
