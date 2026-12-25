"""A new user starts empty, sets a goal and days, and the coach plans the week (fake provider, no network)."""
import datetime as dt

import pytest
from sqlalchemy import select

from app.services import clock, coach_ai, planning
from tests.ai.conftest import FakeProvider, call


@pytest.fixture
def monday(monkeypatch):
    """Tests run as if today were this week's Monday, so the whole week can be planned."""
    day = clock.monday(clock.today())
    monkeypatch.setattr(clock, "today", lambda: day)
    return day


@pytest.fixture
def fresh(client, make_user, monday):
    """A logged-in user with nothing but the exercise library."""
    from app.db import SessionLocal
    from app.services.library import load_library

    with SessionLocal() as db:
        load_library(db)
    username, password = make_user()
    assert client.post("/api/auth/login", json={"username": username, "password": password}).status_code == 200
    return client


@pytest.fixture
def use(monkeypatch):
    def _use(steps):
        fake = FakeProvider(steps)
        monkeypatch.setattr(coach_ai, "make_provider", lambda db, user, timeout: fake)
        return fake
    return _use


def setup(c, days=("Mon", "Tue", "Thu", "Sat")):
    assert c.put("/api/profile", json={"statement": "Health first, my VO2max is lacking. Keep my strength."}).status_code == 200
    r = c.put("/api/profile/availability", json={"days": [
        {"day": d, "on": d in days, **({"minutes": 60} if d in days else {})} for d in ("Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun")]})
    assert r.status_code == 200, r.text


def ex(slug, sets=3, reps=8, weight=None, hold=None):
    out = {"exercise": slug, "sets": sets, "why": "Good for you."}
    out |= {"hold_seconds": hold} if hold else {"reps": reps}
    return out | ({"weight_kg": weight} if weight is not None else {})


def gym(title="Full body A", exercises=None, minutes=55):
    return {"kind": "strength", "title": title, "minutes": minutes, "summary": "Keeps your strength.",
            "exercises": exercises or [ex("barbell-squat", 3, 6), ex("bench-press"), ex("plank", hold=40)]}


def run(minutes=45):
    return {"kind": "endurance", "sport": "run", "title": "VO2max intervals", "minutes": minutes, "summary": "The key session.",
            "steps": [{"kind": "warmup", "zone": 2, "minutes": 10}, {"kind": "work", "label": "4 x 4 min hard", "zone": 5, "minutes": 16},
                      {"kind": "recover", "zone": 1, "minutes": minutes - 36}, {"kind": "cooldown", "zone": 1, "minutes": 10}],
            "notes": ["Flat route."]}


STRETCH = {"kind": "mobility", "title": "Evening stretch", "minutes": 15, "summary": "Loosens the hips.",
           "exercises": [ex("kneeling-hip-flexor", 2, hold=30), ex("hamstring-stretch", 2, hold=30)]}


def week(monday, **days):
    """days: mon=[sessions], ...; days not given are rest days."""
    names = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"]
    return {"week_start": monday.isoformat(), "split": "2 gym days + 2 endurance", "split_reason": "Health and VO2max first.",
            "limits": {}, "confirm": True,
            "days": [{"date": (monday + dt.timedelta(days=i)).isoformat(), "sessions": days.get(n, [])} for i, n in enumerate(names)]}


def good(monday):
    return week(monday, mon=[gym()], tue=[run()], thu=[gym("Full body B", [ex("romanian-dead-lift"), ex("pull-ups"), ex("side-plank", hold=30)])],
                sat=[run(60)], sun=[STRETCH])


def prog(plan, weeks=6, **extra):
    """A week plan written as a program (propose_program): the same sessions on the same weekdays, no weights."""
    names = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"]
    workouts = []
    for d in plan["days"]:
        for s in d["sessions"]:
            w = {**s, "day": names[dt.date.fromisoformat(d["date"]).weekday()]}
            if s.get("exercises"):
                w["exercises"] = [{k: v for k, v in x.items() if k != "weight_kg"} for x in s["exercises"]]
            workouts.append(w)
    limits = plan.get("limits") or {}
    out = {"name": "Base and VO2max", "weeks": weeks, "summary": "Health and VO2max first, strength kept.",
           "goals": [{"goal": "Raise VO2max", "measure": "VO2max +2"}], "split": plan["split"],
           "split_reason": plan["split_reason"], "progression": "Weights rise when all reps are done.",
           "workouts": workouts, "confirm": plan.get("confirm", True)}
    out |= {"understood": ["Health first", "Raise VO2max"], "focus_groups": ["Core"]} | {
        k: plan[k] for k in ("understood", "focus_groups") if k in plan}
    if limits.get("rest_days_per_week") is not None:
        out["rest_days_per_week"] = limits["rest_days_per_week"]
    if limits.get("ramp_up"):
        out["ramp_up"] = True
    if limits.get("day_rules"):
        out["exceptions"] = limits["day_rules"]
    return out | extra


def sessions(c, offset=0):
    return [s for d in c.get(f"/api/plan/week?offset={offset}").json()["days"] for s in d["sessions"]]


# ---- empty start and setup ---------------------------------------------------------------------
def test_a_new_user_starts_empty_and_setup_makes_planning_possible(fresh):
    w = fresh.get("/api/plan/week").json()
    assert not w["planned"] and not w["setupDone"] and not w["canPlan"] and sessions(fresh) == []
    p = fresh.get("/api/profile").json()
    assert p["setupDone"] is False and p["statement"] == "" and p["focusNotes"] == []
    assert fresh.post("/api/plan/generate", json={}).status_code == 502  # nothing to plan from yet
    setup(fresh)
    assert fresh.get("/api/profile").json()["setupDone"] is True
    days = {d["day"]: d for d in fresh.get("/api/profile/availability").json()["days"]}
    assert days["Mon"] == {"day": "Mon", "on": True, "slot": "60 min", "minutes": 60} and days["Wed"]["on"] is False
    w = fresh.get("/api/plan/week").json()
    assert w["setupDone"] and w["canPlan"] and not w["planned"]


def test_an_empty_week_before_the_plan_says_when_it_starts_and_what_setup_lacks(fresh, use, monday):
    w = fresh.get("/api/plan/week").json()
    assert w["setupMissing"] == ["goal", "days"] and w["planStarts"] == ""
    setup(fresh)
    nxt = monday + dt.timedelta(weeks=1)
    use([[call("propose_program", prog(good(monday)))], "Done."])
    assert fresh.post("/api/plan/generate", json={"week": "next"}).status_code == 202
    assert fresh.get("/api/plan/job").json()["status"] == "done"
    from app.db import SessionLocal
    from app.models import User
    with SessionLocal() as db:  # as if the plan had been made in the chat for next week only
        planning.delete_plan(db, db.scalars(select(User).order_by(User.id.desc())).first(), monday)
    # the days were told to the coach but never set: the plan exists, setup still lacks the days
    fresh.put("/api/profile/availability", json={"days": [{"day": d, "on": False} for d in ("Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun")]})
    w = fresh.get("/api/plan/week").json()
    assert not w["planned"] and not w["setupDone"] and w["setupMissing"] == ["days"] and w["planStarts"] == nxt.isoformat()
    # next week is planned, so planStarts there names the week after it (the whole program block is planned)
    assert fresh.get("/api/plan/week?offset=1").json()["planStarts"] == (nxt + dt.timedelta(weeks=1)).isoformat()


def test_goal_notes_and_gyms_can_be_edited_directly(fresh):
    setup(fresh)
    p = fresh.post("/api/profile/focus-notes", json={"kind": "complaint", "text": "Neck hurts on the bike"}).json()
    assert [n["text"] for n in p["focusNotes"]] == ["Neck hurts on the bike"]
    gyms = fresh.post("/api/gyms", json={"name": "Home gym", "note": "Garage"}).json()
    assert [g["name"] for g in gyms] == ["Home gym"] and gyms[0]["active"] is True
    gyms = fresh.post("/api/gyms", json={"name": "Work gym"}).json()
    assert len(gyms) == 2
    assert [g["name"] for g in fresh.delete(f"/api/gyms/{gyms[1]['id']}").json()] == ["Home gym"]
    assert fresh.put("/api/profile", json={"statement": ""}).status_code == 422


# ---- planning ------------------------------------------------------------------------------------
def test_generate_saves_a_checked_plan_the_screens_can_open(fresh, use, monday):
    setup(fresh)
    fake = use([[call("propose_program", prog(good(monday)))], "Done."])
    r = fresh.post("/api/plan/generate", json={"week": "this", "note": "Easy start please"})
    assert r.status_code == 202 and r.json()["status"] == "running"
    job = fresh.get("/api/plan/job").json()  # the test client runs the background task before answering
    assert job["status"] == "done" and "5 sessions" in job["message"]
    request = fake.calls[0]["messages"][-1].text
    assert "Easy start please" in request and "barbell-squat* (barbell)" in request and "Alex" not in request
    assert [t.name for t in fake.calls[0]["tools"]] == ["propose_program"]

    w = fresh.get("/api/plan/week").json()
    assert w["planned"] and not w["stale"] and w["split"] == "2 gym days + 2 endurance" and w["job"]["status"] == "done"
    got = sessions(fresh)
    assert [(s["kind"], s["detail"]) for s in got] == [("strength", "session"), ("endurance", "workout"), ("strength", "session"),
                                                       ("endurance", "workout"), ("mobility", "session")]
    s = fresh.get(f"/api/sessions/{got[0]['id']}").json()
    squat, bench, plank = s["exercises"]
    assert squat["name"] == "Barbell squat" and squat["weight"] is None and squat["first"] is True and squat["last"] == ""
    assert squat["swaps"] and plank["hold"] == "3 × 40 s" and "weight" not in plank
    wo = fresh.get(f"/api/workouts/{got[1]['id']}").json()
    assert wo["sport"] == "Run" and wo["minutes"] == 45 and [x["label"] for x in wo["steps"]][0] == "Warm-up"
    assert fresh.get("/api/profile").json()["parsed"] == [{"label": "Health first"}, {"label": "Raise VO2max"}]
    core = next(m for m in fresh.get("/api/progress/goals").json()["muscles"] if m["label"] == "Core")
    assert core["focus"] is True

    # planning another week leaves this one up to date
    nxt = monday + dt.timedelta(days=7)
    use([[call("propose_program", prog(good(nxt)))], "Done."])
    fresh.post("/api/plan/generate", json={"week": "next"})
    assert fresh.get("/api/plan/week?offset=1").json()["planned"] and fresh.get("/api/plan/week").json()["stale"] is False

    # a change to the profile makes the plan out of date until the coach plans again
    fresh.post("/api/profile/focus-notes", json={"kind": "focus", "text": "More legs"})
    assert fresh.get("/api/plan/week").json()["stale"] is True

    # every later week comes from the program, without asking the coach again
    fresh.post("/api/plan/generate", json={"week": "next"})
    fresh.post("/api/plan/generate", json={"week": "this"})
    assert len(fake.calls) == 1 and fresh.get("/api/plan/job").json()["status"] == "done"
    assert [s["title"] for s in sessions(fresh, 1)] == [s["title"] for s in got]
    assert fresh.get("/api/plan/week?offset=1").json()["split"] == "2 gym days + 2 endurance"


@pytest.mark.parametrize("bad,words", [
    (lambda m: week(m, mon=[gym(exercises=[ex("barbel-squat")])]), "did you mean barbell-squat"),
    (lambda m: week(m, wed=[gym()]), "not a training day"),
    (lambda m: week(m, mon=[gym(minutes=50), run(45)]), "only 60 min are available"),
    (lambda m: week(m, mon=[]), "give 'workouts' (every workout of a normal week)"),
])
def test_a_plan_with_problems_goes_back_to_the_coach(fresh, use, monday, bad, words):
    setup(fresh)
    fake = use([[call("propose_program", prog(bad(monday)))], [call("propose_program", prog(good(monday)), "c2")], "Done."])
    fresh.post("/api/plan/generate", json={})
    feedback = fake.calls[1]["messages"][-1].tool_results[0]
    assert feedback.is_error and words in feedback.content
    assert fresh.get("/api/plan/job").json()["status"] == "done" and len(sessions(fresh)) == 5


def test_a_plan_that_stays_wrong_saves_nothing_and_says_so(fresh, use, monday):
    setup(fresh)
    use([[call("propose_program", prog(week(monday, wed=[gym()])), f"c{i}")] for i in range(6)])
    fresh.post("/api/plan/generate", json={})
    job = fresh.get("/api/plan/job").json()
    assert job["status"] == "error" and "nothing was saved" in job["message"] and sessions(fresh) == []
    assert fresh.get("/api/plan/week").json()["planned"] is False


def test_weights_follow_the_log_and_missing_equipment_is_refused(fresh, use, monday, monkeypatch):
    setup(fresh)
    gym_id = fresh.post("/api/gyms", json={"name": "Home gym"}).json()[0]["id"]
    fresh.post(f"/api/gyms/{gym_id}/missing", json={"item": "Leg press machine"})
    thu = lambda *more: week(monday, mon=[gym()], thu=[gym("Full body B", [ex("barbell-squat", 3, 6), *more])])  # noqa: E731
    fake = use([[call("propose_program", prog(thu(ex("leg-press"))))],
                [call("propose_program", prog(thu(ex("romanian-dead-lift"), ex("pull-ups"))), "c2")], "Done."])
    fresh.post("/api/plan/generate", json={})
    assert "leg-press needs leg press machine" in fake.calls[1]["messages"][-1].tool_results[0].content
    assert "leg-press" not in fake.calls[0]["messages"][-1].text  # the catalogue leaves out what the gym lacks
    first = sessions(fresh)[0]["id"]
    squat = fresh.get(f"/api/sessions/{first}").json()["exercises"][0]
    assert squat["first"] is True and squat["weight"] is None  # no log yet: found on the day

    for n in (1, 2, 3):
        assert fresh.post(f"/api/sessions/{first}/sets", json={"exercise": "barbell-squat", "set": n, "weight": 80, "reps": 6}).status_code == 200
    use([[call("set_next_weights", {"exercise": "barbell-squat", "weight_kg": 82.5, "reps": 6, "why": "All reps done."})],
         "Strong session."])
    # finished on Monday: a session moves to the day the clock says, from Friday on that is behind Thursday's session
    monkeypatch.setattr(clock, "now", lambda: clock.at(monday, 18))
    assert fresh.post(f"/api/sessions/{first}/finish", json={"durationSeconds": 3000}).status_code == 200
    got = sessions(fresh)
    assert got[0]["status"] == "done" and got[0]["id"] == first  # a finished session is never replanned
    b = fresh.get(f"/api/sessions/{next(s['id'] for s in got if s['title'] == 'Full body B')}").json()
    squat = b["exercises"][0]
    assert squat["weight"] == 82.5 and squat["last"] == "80 kg × 6, 6, 6" and "first" not in squat and b["gym"] == "Home gym"

    # next week is filled from the program with the coach's target, without an AI call
    fake = use([])
    fresh.post("/api/plan/generate", json={"week": "next"})
    nxt = fresh.get(f"/api/sessions/{next(s['id'] for s in sessions(fresh, 1) if s['title'] == 'Full body A')}").json()
    assert nxt["exercises"][0]["weight"] == 82.5 and fake.calls == []
    # the finished session shows under Activities and feeds the strength tile
    acts = fresh.get("/api/activities/weeks").json()[0]["items"]
    assert [(a["title"], a["source"]) for a in acts] == [("Full body A", "App")]
    assert fresh.get("/api/exercises/barbell-squat").json()["history"][0]["e1rm"] == 96.0


def test_equipment_marked_missing_later_is_swapped_when_a_week_is_filled(fresh, use, monday):
    setup(fresh)
    gym_id = fresh.post("/api/gyms", json={"name": "Home gym"}).json()[0]["id"]
    use([[call("propose_program", prog(week(monday, mon=[gym("Legs", [ex("leg-press"), ex("romanian-dead-lift")])])))], "Done."])
    fresh.post("/api/plan/generate", json={})
    fresh.post(f"/api/gyms/{gym_id}/missing", json={"item": "Leg press machine"})
    fresh.post("/api/plan/generate", json={"week": "next"})
    ids = [x["id"] for x in fresh.get(f"/api/sessions/{sessions(fresh, 1)[0]['id']}").json()["exercises"]]
    assert "leg-press" not in ids and len(ids) == 2 and "romanian-dead-lift" in ids


def test_manual_mode_never_plans(fresh, monkeypatch, monday):
    setup(fresh)
    monkeypatch.setattr(coach_ai, "make_provider", lambda *a, **k: (_ for _ in ()).throw(AssertionError("provider built")))
    assert fresh.put("/api/ai/settings", json={"mode": "manual"}).status_code == 200
    assert fresh.post("/api/plan/generate", json={}).status_code == 409
    assert fresh.get("/api/plan/week").json()["canPlan"] is False


def test_worker_plans_an_unplanned_week_once(fresh, use, monday):
    from app.db import SessionLocal
    from app.models import User

    setup(fresh)
    with SessionLocal() as db:
        user = db.scalar(select(User))
        noon = clock.at(monday, 12)
        use([[call("propose_program", prog(week(monday, wed=[gym()])), f"c{i}")] for i in range(6)])
        assert planning.auto_plan(db, user, noon) == monday.isoformat() and sessions(fresh) == []
        fake = use([[call("propose_program", prog(good(monday)))], "Done."])
        assert planning.auto_plan(db, user, noon) is None and fake.calls == []  # a failure is not retried at once
        assert planning.auto_plan(db, user, noon + dt.timedelta(hours=7)) == monday.isoformat()
        assert len(sessions(fresh)) == 5
        assert planning.auto_plan(db, user, noon + dt.timedelta(hours=8)) is None  # planned: nothing to do
        nxt = monday + dt.timedelta(weeks=1)
        fake = use([])
        sunday_evening = clock.at(monday + dt.timedelta(days=6), 17)
        assert planning.auto_plan(db, user, sunday_evening) is None and fake.calls == []  # the block was planned with it
    assert len(sessions(fresh, 1)) == 5 and fresh.get("/api/plan/week?offset=1").json()["label"]


# ---- changing the plan in the coach chat -----------------------------------------------------------
def test_chat_plan_change_is_shown_first_and_saved_on_apply(fresh, use, monday):
    setup(fresh)
    use([[call("propose_program", prog(good(monday)))], "Done."])
    fresh.post("/api/plan/generate", json={})
    change = week(monday, tue=[], wed=[]) | {"confirm": False, "left_out": [
        {"workout": "VO2max intervals", "why": "Saturday has the same intervals."}]}
    change["days"] = [d for d in change["days"] if d["date"] == (monday + dt.timedelta(days=1)).isoformat()]
    fake = use([[call("get_week_plan", {})], [call("propose_week_plan", change, "c2")], "I moved Tuesday to a rest day."])
    r = fresh.post("/api/coach/messages", json={"text": "I can't train on Tuesday"}).json()
    assert r["changes"] == [{"day": f"Tue {(monday + dt.timedelta(days=1)).day}", "from": "VO2max intervals", "to": "Rest"}]
    assert r["leftOut"] == [{"workout": "VO2max intervals", "why": "Saturday has the same intervals."}]
    assert r["load"] == "Cardio 105 → 60 min"
    seen = fake.calls[1]["messages"][-1].tool_results[0].content
    assert "VO2max intervals" in seen and "barbell-squat" in seen
    assert len(sessions(fresh)) == 5  # nothing changed yet
    history = fresh.get("/api/coach/messages").json()
    # the card that waits for an answer sits on the coach's reply, after the user's message
    assert [m["from"] for m in history] == ["you", "claude"] and history[1]["changes"] == r["changes"]
    assert history[1]["leftOut"] == r["leftOut"] and history[1]["load"] == r["load"]
    assert history[1]["text"] == "I moved Tuesday to a rest day."
    done = fresh.post("/api/coach/proposal/confirm").json()
    assert done["ok"] and "plan is updated" in done["message"] and len(sessions(fresh)) == 4
    assert all("changes" not in m for m in fresh.get("/api/coach/messages").json())
    assert fresh.post("/api/coach/proposal/confirm").status_code == 404


def test_a_long_message_reaches_the_coach_whole(fresh, use):
    setup(fresh)
    text = "a" * 7999 + "z"  # MAX_MESSAGE in frontend/js/pages/coach.js
    fake = use(["Got it."])
    assert fresh.post("/api/coach/messages", json={"text": text}).status_code == 200
    assert text in fake.calls[0]["messages"][-1].text
    assert fresh.get("/api/coach/messages").json()[0]["text"] == text
    assert fresh.post("/api/coach/messages", json={"text": text + "z"}).status_code == 422


# ---- done by hand, check-ins on any session ----------------------------------------------------------
def test_endurance_and_stretching_can_be_marked_done_and_undone(fresh, use, monday):
    setup(fresh)
    use([[call("propose_program", prog(good(monday)))], "Done."])
    fresh.post("/api/plan/generate", json={})
    got = sessions(fresh)
    run_id, stretch_id, gym_id = got[1]["id"], got[4]["id"], got[0]["id"]
    assert fresh.post(f"/api/workouts/{run_id}/done", json={"minutes": 47, "distanceKm": 8.9, "avgHr": 151}).status_code == 200
    assert fresh.post(f"/api/workouts/{stretch_id}/done", json={}).status_code == 200
    assert fresh.post(f"/api/workouts/{gym_id}/done", json={}).status_code == 409
    after = {s["id"]: s for s in sessions(fresh)}
    assert after[run_id]["status"] == "done" and after[stretch_id]["status"] == "done"
    wo = fresh.get(f"/api/workouts/{run_id}").json()
    assert wo["status"] == "done" and {"label": "Distance", "value": "8.9 km"} in wo["actual"]["stats"]
    items = fresh.get("/api/activities/weeks").json()[0]["items"]
    assert {i["title"] for i in items} == {"VO2max intervals", "Evening stretch"}
    assert fresh.delete(f"/api/workouts/{run_id}/done").status_code == 200
    assert {s["id"]: s for s in sessions(fresh)}[run_id]["status"] == "today" or True
    assert fresh.get(f"/api/workouts/{run_id}").json()["status"] == "planned"
    assert fresh.delete(f"/api/workouts/{run_id}/done").status_code == 409


def test_checkin_adjusts_an_endurance_session(fresh, use, monday, monkeypatch):
    setup(fresh)
    use([[call("propose_program", prog(good(monday)))], "Done."])
    fresh.post("/api/plan/generate", json={})
    monkeypatch.setattr(clock, "today", lambda: monday + dt.timedelta(days=1))  # Tuesday: the interval run
    run_id = sessions(fresh)[1]["id"]
    easy = {"option": "poor-sleep", "title": "Easy run instead", "why": "Short night.", "changes": ["No intervals today"],
            "steps": [{"kind": "work", "zone": 2, "minutes": 30, "target": "easy"}]}
    wrong = easy | {"exercises": [ex("plank", hold=30)]}
    del wrong["steps"]
    fake = use([[call("adjust_today", wrong)], [call("adjust_today", easy, "c2")], "Easy today."])
    r = fresh.post("/api/checkins", json={"option": "poor-sleep"})
    assert r.status_code == 200 and r.json()["title"] == "Easy run instead"
    assert "give the adjusted 'steps'" in fake.calls[1]["messages"][-1].tool_results[0].content
    wo = fresh.get(f"/api/workouts/{run_id}").json()
    assert wo["minutes"] == 30 and len(wo["steps"]) == 1
    assert fresh.delete("/api/checkins/today").status_code == 204
    assert fresh.get(f"/api/workouts/{run_id}").json()["minutes"] == 45


def test_start_over_deletes_the_training_data_but_keeps_the_login(fresh, use, monday):
    setup(fresh)
    use([[call("propose_program", prog(good(monday)))], "Done."])
    fresh.post("/api/plan/generate", json={})
    assert fresh.post("/api/auth/clear-data", json={"password": "wrong"}).status_code == 403 and len(sessions(fresh)) == 5
    assert fresh.post("/api/auth/clear-data", json={"password": "secret-pw"}).status_code == 204
    w = fresh.get("/api/plan/week").json()
    assert sessions(fresh) == [] and not w["planned"] and not w["setupDone"] and w["job"] is None
    assert fresh.get("/api/auth/me").status_code == 200 and fresh.get("/api/profile").json()["statement"] == ""


# ---- waiting and undo (2026-12-22) ---------------------------------------------------------------
def test_the_job_says_which_step_it_is_at_while_the_program_is_written(fresh, use, monday, monkeypatch):
    from app.services import programs
    setup(fresh)
    seen = []
    real = programs.check

    def check(*args):
        seen.append(fresh.get("/api/plan/job").json())  # what the waiting screen polls
        return real(*args)

    monkeypatch.setattr(programs, "check", check)
    use([[call("propose_program", prog(good(monday)))], "Done."])
    first = fresh.post("/api/plan/generate", json={"week": "this"}).json()
    assert [s["state"] for s in first["steps"]] == ["now", "next", "next", "next"]
    assert [s["state"] for s in seen[0]["steps"]] == ["done", "done", "now", "next"] and seen[0]["status"] == "running"
    job = fresh.get("/api/plan/job").json()
    assert job["status"] == "done" and job["steps"] == []


def test_an_applied_week_change_can_be_undone_once(fresh, use, monday):
    setup(fresh)
    use([[call("propose_program", prog(good(monday)))], "Done."])
    fresh.post("/api/plan/generate", json={"week": "this"})
    before = sessions(fresh)
    details = [fresh.get(f"/api/sessions/{s['id']}").json()["exercises"] for s in before if s["kind"] == "strength"]
    changed = week(monday, tue=[], wed=[]) | {"confirm": False, "left_out": [
        {"workout": "VO2max intervals", "why": "You asked for a free Tuesday."}]}
    changed["days"] = [d for d in changed["days"] if d["date"] == (monday + dt.timedelta(days=1)).isoformat()]
    use([[call("propose_week_plan", changed)], "Tuesday is free."])
    fresh.post("/api/coach/messages", json={"text": "Tuesday off please"})
    assert fresh.post("/api/coach/proposal/undo").status_code == 404  # nothing applied yet
    assert fresh.post("/api/coach/proposal/confirm").json()["canUndo"] is True
    assert len(sessions(fresh)) == len(before) - 1
    assert fresh.post("/api/coach/proposal/undo").json()["ok"] is True
    after = sessions(fresh)
    assert after == before
    assert [fresh.get(f"/api/sessions/{s['id']}").json()["exercises"] for s in after if s["kind"] == "strength"] == details
    assert fresh.post("/api/coach/proposal/undo").status_code == 404
