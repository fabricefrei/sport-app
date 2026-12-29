"""Correcting what was done: the day, the length, the sport, how hard, and a gym session's exercises. What is counted from
it follows, and an import does not take it back."""
import datetime as dt

import pytest
from sqlalchemy import select

from app.models import Activity, Metric, PlannedSession, SessionResult, SetLog, User
from app.services import clock, garmin_sync
from tests.test_garmin import START, FakeGarmin, garmin, item, user  # noqa: F401
from tests.test_health_connect import phone, plan, run, send, status, wanted  # noqa: F401
from tests.test_read_endpoints import demo  # noqa: F401
from tests.test_session_edit import items, load_library


def day(back=0):
    return (clock.today() - dt.timedelta(days=back)).isoformat()


def edit(c, activity, code=200, **changes):
    r = c.put(f"/api/activities/{activity}", json=changes)
    assert r.status_code == code, r.text
    return r.json()


def log(c, **more):
    r = c.post("/api/activities/log", json={"title": "Hike", "date": day(), "minutes": 60, **more})
    assert r.status_code == 200, r.text
    return r.json()


def in_week(c, sid, offset=0):
    return next(((d["iso"], s) for d in c.get(f"/api/plan/week?offset={offset}").json()["days"] for s in d["sessions"] if s["id"] == sid), None)


def the(model, *where):
    from app.db import SessionLocal
    with SessionLocal() as db:
        return db.scalar(select(model).where(*where))


# ---- logged by hand ---------------------------------------------------------------------------------------
def test_everything_of_a_logged_workout_can_change_and_undo_puts_it_back(demo):  # noqa: F811
    made = log(demo)
    before = demo.get(f"/api/activities/{made['id']}").json()
    assert before["sport"] == "hike" and set(before["can"]) == {"title", "sport", "date", "minutes", "distanceKm", "intensity"}
    after = edit(demo, made["id"], title="Football with friends", sport="football", date=day(1), minutes=90, intensity="hard")
    assert (after["title"], after["sport"], after["date"], after["minutes"], after["intensity"]) == (
        "Football with friends", "football", day(1), 90, "hard")
    iso, row = in_week(demo, made["session"])
    assert iso == day(1) and (row["title"], row["sport"], row["kind"], row["minutes"], row["intensity"]) == (
        "Football with friends", "football", "other", 90, "hard")
    s = the(PlannedSession, PlannedSession.slug == made["session"])
    assert s.moved_from is None  # it was planned for no day
    edit(demo, made["id"], **{k: before[k] for k in before["can"]})
    assert demo.get(f"/api/activities/{made['id']}").json() == before
    assert in_week(demo, made["session"])[0] == day()


def test_the_calories_follow(demo):  # noqa: F811
    demo.post("/api/body-weight", json={"kg": 70})
    made = log(demo)

    def kcal():
        return next(w["kcal"] for w in demo.get("/api/integrations/health/export").json()["workouts"] if w["id"] == made["id"])
    first = kcal()
    edit(demo, made["id"], minutes=120)
    assert kcal() == pytest.approx(2 * first, abs=1)


def test_what_does_not_fit_is_refused(demo):  # noqa: F811
    made = log(demo)
    edit(demo, made["id"], 409, date=day(61))
    edit(demo, made["id"], 409, date=day(-1))
    edit(demo, made["id"], 409, sport="quidditch")
    edit(demo, made["id"], 409, minutes=None)
    edit(demo, made["id"], 422, minutes=0)
    edit(demo, made["id"], 409, avgHr=120)
    demo.post("/api/auth/logout")
    demo.post("/api/auth/login", json={"username": "other", "password": "other-pw"})
    assert demo.get(f"/api/activities/{made['id']}").status_code == 404
    edit(demo, made["id"], 404, minutes=30)


# ---- ticked off by hand -------------------------------------------------------------------------------------
def test_a_ticked_off_workout_on_another_day_as_another_sport(demo):  # noqa: F811
    sid = next(s["id"] for d in demo.get("/api/plan/week").json()["days"] for s in d["sessions"]
               if s.get("detail") == "workout" and s["status"] == "planned")
    planned = the(PlannedSession, PlannedSession.slug == sid).date
    demo.post(f"/api/workouts/{sid}/done", json={"minutes": 50})
    done = demo.get(f"/api/workouts/{sid}").json()
    after = edit(demo, done["doneId"], date=day(2), minutes=70, sport="football", avgHr=140, intensity="hard")
    assert (after["minutes"], after["avgHr"], after["title"]) == (70, 140, done["title"])
    s = the(PlannedSession, PlannedSession.slug == sid)
    assert (s.date.isoformat(), s.moved_from, s.status) == (day(2), planned, "done")
    now = demo.get(f"/api/workouts/{sid}").json()
    assert now["sport"] == "Football" and now["plannedSport"] == done["sport"]
    edit(demo, done["doneId"], date=planned.isoformat() if planned <= clock.today() else day())
    # not done after all: open on the day it was planned for
    demo.delete(f"/api/workouts/{sid}/done")
    s = the(PlannedSession, PlannedSession.slug == sid)
    assert (s.date, s.moved_from, s.status) == (planned, None, "planned")


# ---- a gym session ---------------------------------------------------------------------------------------------
def gym(c, weight=60.0):
    load_library()
    # not the squat of the test week: that one has a target of the coach and a history
    body = [x for x in items(c.get("/api/sessions/gym-full").json()) if x["id"] != "squat" and x.get("reps")]
    assert c.put("/api/sessions/gym-full/plan", json={"exercises": body}).status_code == 200
    for n in (1, 2):
        assert c.post("/api/sessions/gym-full/sets", json={"exercise": body[0]["id"], "set": n, "weight": weight, "reps": 5}).status_code == 200
    c.post("/api/sessions/gym-full/finish", json={"durationSeconds": 10800})
    return body, c.get("/api/sessions/gym-full/result").json()["activityId"]


def test_a_gym_session_gets_another_day_and_length(demo):  # noqa: F811
    body, activity = gym(demo)
    assert demo.get(f"/api/activities/{activity}").json()["can"] == ["date", "minutes"]
    s = the(PlannedSession, PlannedSession.slug == "gym-full")
    old = the(SetLog, SetLog.session_id == s.id).done_at
    edit(demo, activity, date=day(2), minutes=50)
    assert demo.get("/api/sessions/gym-full/result").json()["duration"] == "50 min"
    assert in_week(demo, "gym-full")[0] == day(2)
    moved = the(SetLog, SetLog.session_id == s.id).done_at
    assert dt.timedelta(days=1, hours=20) < old - moved < dt.timedelta(days=2, hours=4)
    metric = the(Metric, Metric.metric == f"e1rm:{body[0]['id']}", Metric.source == "app", Metric.measured_on == the(
        SessionResult, SessionResult.session_id == s.id).finished_at.date())
    assert metric.value == pytest.approx(70)
    r = the(SessionResult, SessionResult.session_id == s.id)
    assert the(Metric, Metric.metric == f"e1rm:{body[0]['id']}", Metric.measured_on > r.finished_at.date(), Metric.source == "app") is None


def test_a_session_finished_just_after_midnight_keeps_its_day_when_corrected(demo, monkeypatch):  # noqa: F811
    """The day is the one of the user's time zone, also for a time that comes back from the database in UTC."""
    from app.db import SessionLocal
    now = clock.at(clock.today(), 0, 30)
    monkeypatch.setattr(clock, "now", lambda: now)
    body, activity = gym(demo)
    first = body[0]["id"]

    def maxes():
        with SessionLocal() as db:
            return [(m.measured_on, m.value) for m in db.scalars(select(Metric).where(
                Metric.metric == f"e1rm:{first}", Metric.source == "app").order_by(Metric.measured_on))]
    assert maxes() == [(clock.today(), pytest.approx(70))]
    for n in (1, 2):
        demo.post("/api/sessions/gym-full/sets", json={"exercise": first, "set": n, "weight": 66, "reps": 5})
    assert maxes() == [(clock.today(), pytest.approx(77))]
    edit(demo, activity, date=day(3))  # it began the evening before: two days earlier now
    assert maxes() == [(clock.today() - dt.timedelta(days=2), pytest.approx(77))]


def test_exercises_of_a_finished_session_are_added_swapped_and_taken_out(demo):  # noqa: F811
    body, _ = gym(demo)
    first = body[0]["id"]
    with_new = [*body, {"id": "trap-bar-deadlift", "sets": 2, "reps": 5}]
    r = demo.put("/api/sessions/gym-full/plan", json={"exercises": with_new})
    assert r.status_code == 200, r.text
    demo.post("/api/sessions/gym-full/sets", json={"exercise": "trap-bar-deadlift", "set": 1, "weight": 100, "reps": 5})
    assert any("100" in h["title"] for h in demo.get("/api/sessions/gym-full/result").json()["highlights"])
    # swapped afterwards: the sets are the other exercise, and the first one has no estimated max of that day any more
    out = demo.post("/api/sessions/gym-full/swap", json={"exercise": first, "name": "Leg Press"}).json()
    other = out["swapped"][first]["id"]
    assert other and {x["done"] for x in out["sets"] if x["exercise"] == first} == {other}
    result = the(SessionResult, SessionResult.session_id == the(PlannedSession, PlannedSession.slug == "gym-full").id)
    today = result.finished_at.date()
    assert the(Metric, Metric.metric == f"e1rm:{first}", Metric.measured_on == today) is None
    assert the(Metric, Metric.metric == f"e1rm:{other}", Metric.measured_on == today).value == pytest.approx(70)
    # one with sets goes once its sets are taken back
    r = demo.put("/api/sessions/gym-full/plan", json={"exercises": body})
    assert r.status_code == 409
    demo.delete("/api/sessions/gym-full/sets/trap-bar-deadlift/1")
    assert demo.put("/api/sessions/gym-full/plan", json={"exercises": body}).status_code == 200
    assert the(Metric, Metric.metric == "e1rm:trap-bar-deadlift", Metric.measured_on == today) is None


def test_a_corrected_weight_reaches_the_weeks_that_took_it_over(demo, monkeypatch):  # noqa: F811
    from app.db import SessionLocal
    from app.services import coach_ai
    asked = []
    monkeypatch.setattr(coach_ai, "next_weights_in_background", lambda uid, slug: asked.append(slug))
    body, _ = gym(demo, weight=600)
    first = body[0]["id"]
    with SessionLocal() as db:
        s = db.scalar(select(PlannedSession).where(PlannedSession.slug == "gym-full"))
        db.add(PlannedSession(user_id=s.user_id, slug="later", date=clock.today() + dt.timedelta(days=8), kind="strength", title="Later",
                              minutes=40, status="planned", content={"exercises": [{"id": first, "sets": 3, "reps": 5, "weight": None, "first": True}]}))
        db.commit()
        from app.services import programs
        programs.refresh_weights(db, db.get(User, s.user_id))

    def planned():
        return demo.get("/api/sessions/later").json()["exercises"][0]["weight"]
    assert planned() == 600
    asked.clear()
    for n in (1, 2):
        demo.post("/api/sessions/gym-full/sets", json={"exercise": first, "set": n, "weight": 60, "reps": 5})
    assert demo.post("/api/sessions/gym-full/corrected").status_code == 204
    assert planned() == 60 and asked == ["gym-full"]
    assert demo.post("/api/sessions/later/corrected").status_code == 404  # not finished


# ---- recordings -------------------------------------------------------------------------------------------------
def recording(uid):
    return the(Activity, Activity.user_id == uid)


def test_a_watch_left_running_is_cut_and_comes_back_whole(client, user, garmin):  # noqa: F811
    from app.db import SessionLocal
    uid = user
    with SessionLocal() as db:
        garmin_sync.import_activity(db, db.get(User, uid), garmin, item(), hr_zones=[90, 110, 130, 150, 170], ftp=250)
        db.commit()
    whole = recording(uid)
    assert whole.minutes == 40
    after = edit(client, whole.id, minutes=20)
    a = recording(uid)
    assert after["distanceKm"] == pytest.approx(16, abs=0.2) and a.metrics["duration_s"] == 1200
    assert sum(a.metrics["hr_zone_minutes"].values()) == pytest.approx(20, abs=0.3)
    assert len(a.metrics["curve"]["hr"]) == 120
    with SessionLocal() as db:  # the next import knows it
        assert garmin_sync.import_activity(db, db.get(User, uid), garmin, item(), hr_zones=None, ftp=None) is None
    edit(client, whole.id, minutes=40)
    assert (recording(uid).metrics, recording(uid).distance_km) == (whole.metrics, whole.distance_km)
    edit(client, whole.id, 409, date=day(3))


def test_a_corrected_sport_takes_the_planned_workout(client, user, phone):  # noqa: F811
    plan(user)
    body = {**run(), "type": 4}  # the phone took it for a ride
    send(client, body)
    a = recording(user)
    s = the(PlannedSession, PlannedSession.user_id == user)
    assert a.matched_session_id == s.id  # a ride can stand for the run
    edit(client, a.id, sport="football", intensity="hard")
    a = recording(user)
    assert (a.kind, a.matched_session_id, status(user)) == ("other", None, "planned")
    edit(client, a.id, sport="run")
    assert (recording(user).kind, recording(user).matched_session_id, status(user)) == ("endurance", s.id, "done")
    assert wanted(client, body) == []


def test_a_better_recording_keeps_the_corrections(client, user, phone):  # noqa: F811
    from app.db import SessionLocal
    send(client, run())
    edit(client, recording(user).id, title="Run with Anna", intensity="easy")
    fake = FakeGarmin([item(type_key="running")])
    with SessionLocal() as db:
        garmin_sync.import_activity(db, db.get(User, user), fake, item(type_key="running"), hr_zones=None, ftp=None)
        db.commit()
    a = recording(user)
    assert (a.source, a.title, a.metrics["intensity"]) == ("garmin", "Run with Anna", "easy")
    assert START == a.start


def test_older_weeks_as_far_as_something_was_done(demo):  # noqa: F811
    from app.db import SessionLocal
    assert demo.get("/api/activities/weeks?back=8").json() == []
    with SessionLocal() as db:
        a = db.scalar(select(Activity))
        db.add(Activity(user_id=a.user_id, source="fit", external_id="x", kind="other", title="Judo", minutes=60, metrics={},
                        start=clock.at(clock.monday(clock.today()) - dt.timedelta(weeks=8), 10)))
        db.commit()
    weeks = demo.get("/api/activities/weeks?back=8").json()
    assert [w["label"] for w in weeks] == ["8 weeks ago"] and "Judo" in [i["title"] for i in weeks[0]["items"]]
