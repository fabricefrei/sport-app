"""A program the user writes themselves (PUT /api/program): saved without AI, weeks planned from it, changeable
again (also a coach's program), and checked: known exercises the user may see, content that fits the kind."""
from tests.test_read_endpoints import demo  # noqa: F401  (fixture)
from tests.test_write_endpoints import login_other

PROGRAM = {
    "name": "My winter block", "weeks": 6, "goal": "Keep strength, more endurance",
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
    assert draft["byYou"] is True and draft["weeks"] == 6 and draft["goal"] == "Keep strength, more endurance"
    days = {w["day"]: w for w in draft["workouts"]}
    assert days["mon"]["exercises"][0] == {"id": "squat", "name": days["mon"]["exercises"][0]["name"],
                                           "logging": days["mon"]["exercises"][0]["logging"], "sets": 3, "reps": 8,
                                           "seconds": None}
    assert days["sun"]["title"] == "Stretching" and days["wed"]["steps"] == [{"kind": "work", "minutes": 60, "zone": 2}]

    # the weeks are planned from it, without the coach
    week = demo.get("/api/plan/week", params={"offset": 1}).json()
    titles = [i.get("title") for d in week["days"] for i in d.get("sessions", [])]
    assert "Legs" in titles and "Easy ride" in titles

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
