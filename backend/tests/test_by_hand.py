"""The plan changed by hand: a workout moved, a change for every week, training days, days off, training on top of the
plan and what was trained without a watch (services/by_hand.py, services/activities.py log)."""
import datetime as dt

import pytest

from tests.ai.conftest import call
from tests.test_delete_planned import delete
from tests.test_done_early import EASY, at, editor, find, finish, planned  # noqa: F401
from tests.test_planning import STRETCH, ex, fresh, gym, monday, prog, run, sessions, setup, use, week  # noqa: F401
from tests.test_short_week import LEGS, UPPER, chat, day, only, plan
from tests.test_user_wishes import every_day, plan_of


def post(c, path, status=200, **body):
    r = c.post(f"/api{path}", json=body)
    assert r.status_code == status, r.text
    return r.json() if r.content else None


def move(c, title, to, every=False, status=200):
    return post(c, "/plan/move", status, id=find(c, title)["id"], to=to, every=every)


def undo(c, answer):
    post(c, "/plan/undo", 204, id=answer["undo"])


# ---- moving ----------------------------------------------------------------------------------------------
def test_moved_for_this_week_only_and_back(planned, monday):
    before, s = plan_of(planned), find(planned, "Easy run")
    said = move(planned, "Easy run", day(monday, 4))
    assert said["message"] == "Easy run: now on Friday."
    assert plan_of(planned) == before | {"thu": [], "fri": [("endurance", "Easy run")]}
    assert "moved from Thursday" in planned.get(f"/api/workouts/{s['id']}").json()["day"]
    assert plan_of(planned, 1)["thu"] == [("endurance", "Easy run")] and plan_of(planned, 1)["fri"] == []
    editor(planned, name="Changed")  # filling the week again does not bring Thursday's back
    assert plan_of(planned)["thu"] == [] and plan_of(planned)["fri"] == [("endurance", "Easy run")]
    move(planned, "Easy run", day(monday, 3))
    assert plan_of(planned) == before and "moved" not in planned.get(f"/api/workouts/{s['id']}").json()["day"]


def test_undo_brings_it_back_once(planned, monday):
    before = plan_of(planned)
    said = move(planned, "Legs", day(monday, 2))
    undo(planned, said)
    assert plan_of(planned) == before
    post(planned, "/plan/undo", 409, id=said["undo"])


def test_every_week_moves_it_in_the_program(planned, monday):
    s = find(planned, "Easy run")["id"]
    before, later = plan_of(planned), plan_of(planned, 1)
    said = move(planned, "Easy run", day(monday, 4), every=True)
    assert said["message"] == "Easy run: every Friday from now on."
    for week_ in (0, 1, 3):
        assert plan_of(planned, week_)["fri"] == [("endurance", "Easy run")] and plan_of(planned, week_)["thu"] == []
    assert find(planned, "Easy run")["id"] == s
    assert planned.get("/api/plan/week").json()["stale"] is False
    undo(planned, said)
    assert plan_of(planned) == before and plan_of(planned, 1) == later


def test_a_moved_one_takes_what_the_program_has_for_it_later(planned, monday):
    move(planned, "Easy run", day(monday, 4))
    p = planned.get("/api/program/draft").json()["program"]
    run_ = next(w for w in p["workouts"] if w["title"] == "Easy run")
    run_["steps"][0]["minutes"] = 55
    editor(planned, workouts=[{k: w[k] for k in ("day", "kind", "title", "minutes", "sport")} | (
        {"steps": w["steps"]} if w["kind"] == "endurance" else
        {"exercises": [{k: x[k] for k in ("id", "sets", "reps", "seconds")} for x in w["exercises"]]}) for w in p["workouts"]])
    got = find(planned, "Easy run")
    assert got["minutes"] == 55 and plan_of(planned)["fri"] == [("endurance", "Easy run")] and plan_of(planned)["thu"] == []
    editor(planned, workouts=[{"day": "mon", "kind": "strength", "title": "Legs", "minutes": 40,
                               "exercises": [{"id": "barbell-squat", "sets": 3, "reps": 8}]}])
    assert plan_of(planned)["fri"] == []  # the program dropped it


def test_moved_forward_done_and_not_done_after_all(planned, monday, monkeypatch):
    move(planned, "Upper body", day(monday, 1))
    at(monkeypatch, monday + dt.timedelta(days=1))
    s = finish(planned, "Upper body")
    editor(planned, name="Changed")
    got = plan_of(planned)
    assert ("strength", "Upper body") in got["tue"] and got["sat"] == []
    activity = next(a for a in planned.get("/api/activities/weeks").json()[0]["items"] if a["title"] == "Upper body")
    planned.delete(f"/api/activities/{activity['id']}")
    assert find(planned, "Upper body")["id"] == s["id"] and ("strength", "Upper body") in plan_of(planned)["tue"]


def test_a_missed_one_can_still_be_moved_and_what_cannot(planned, monday, monkeypatch):
    at(monkeypatch, monday + dt.timedelta(days=2))
    move(planned, "Legs", day(monday, 4))
    assert plan_of(planned)["tue"] == [] and plan_of(planned)["fri"] == [("strength", "Legs")]
    editor(planned, name="Changed")
    assert plan_of(planned)["fri"] == [("strength", "Legs")]
    move(planned, "Easy run", day(monday, 0), status=409)  # over
    move(planned, "Easy run", day(monday, 8), status=409)  # another week
    s = finish(planned, "Upper body")
    post(planned, "/plan/move", 409, id=s["id"], to=day(monday, 4))


def test_deleted_after_it_was_moved_it_stays_away(planned, monday):
    move(planned, "Easy run", day(monday, 4))
    delete(planned, find(planned, "Easy run")["id"])
    editor(planned, name="Changed")
    assert plan_of(planned)["thu"] == plan_of(planned)["fri"] == []


# ---- a change for every week --------------------------------------------------------------------------------
def edit(c, title, change):
    s = c.get(f"/api/sessions/{find(c, title)['id']}").json()
    items = [{"id": x["id"], "sets": x["sets"], "reps": x.get("reps"), "seconds": x.get("seconds"), "weight": x.get("weight")}
             for x in s["exercises"]]
    r = c.put(f"/api/sessions/{s['id']}/plan", json={"exercises": change(items)})
    assert r.status_code == 200, r.text
    return r.json()


def exercises_of(c, title, offset=0):
    s = c.get(f"/api/sessions/{find(c, title, offset)['id']}").json()
    return [(x["id"], x["sets"], x.get("reps")) for x in s["exercises"]]


def test_changed_sets_and_exercises_go_into_the_program_when_asked(planned):
    s = find(planned, "Legs")["id"]
    assert "everyWeek" not in planned.get(f"/api/sessions/{s}").json()
    changed = edit(planned, "Legs", lambda items: [items[0] | {"sets": 2}, {"id": "bench-press", "sets": 3, "reps": 9}])
    assert changed["everyWeek"] is True
    before = exercises_of(planned, "Legs", 1)
    assert before == [("barbell-squat", 3, 6), ("romanian-dead-lift", 3, 8)]
    said = post(planned, f"/sessions/{s}/every-week")
    assert exercises_of(planned, "Legs", 1) == exercises_of(planned, "Legs") == [("barbell-squat", 2, 6), ("bench-press", 3, 9)]
    assert "everyWeek" not in planned.get(f"/api/sessions/{s}").json()
    undo(planned, said)
    assert exercises_of(planned, "Legs", 1) == before


def test_changed_back_to_the_plan_there_is_nothing_to_take_over(planned):
    edit(planned, "Legs", lambda items: [items[0] | {"sets": 2}])
    back = edit(planned, "Legs", lambda items: [items[0] | {"sets": 3}, {"id": "romanian-dead-lift", "sets": 3, "reps": 8}])
    assert "everyWeek" not in back
    heavier = edit(planned, "Legs", lambda items: [items[0] | {"weight": 100}, items[1]])
    assert "everyWeek" not in heavier  # weights follow the logs, not the program


def test_a_swap_in_the_gym_for_every_week(planned):
    s = find(planned, "Legs")["id"]
    post(planned, f"/sessions/{s}/swap", exercise="barbell-squat", name="Leg Press")
    said = planned.get(f"/api/sessions/{s}").json()
    assert said["everyWeek"] is True
    slug = planned.get(f"/api/sessions/{s}/log").json()["swapped"]["barbell-squat"]["id"]
    assert slug
    post(planned, f"/sessions/{s}/every-week")
    assert exercises_of(planned, "Legs", 1) == [(slug, 3, 6), ("romanian-dead-lift", 3, 8)]


def test_only_the_swap_for_every_week_when_the_session_was_made_shorter(planned):
    s = find(planned, "Legs")["id"]
    edit(planned, "Legs", lambda items: [items[0] | {"sets": 1}])
    post(planned, f"/sessions/{s}/swap", exercise="barbell-squat", name="Leg Press")
    slug = planned.get(f"/api/sessions/{s}/log").json()["swapped"]["barbell-squat"]["id"]
    post(planned, f"/sessions/{s}/every-week", exercise="barbell-squat")
    assert exercises_of(planned, "Legs", 1) == [(slug, 3, 6), ("romanian-dead-lift", 3, 8)]
    assert planned.get(f"/api/sessions/{s}").json()["exercises"][0]["sets"] == 1


def test_an_edited_session_keeps_its_change_when_another_workout_is_moved(planned, monday):
    edit(planned, "Legs", lambda items: [items[0] | {"sets": 1}])
    move(planned, "Easy run", day(monday, 4), every=True)
    assert exercises_of(planned, "Legs") == [("barbell-squat", 1, 6)]
    assert exercises_of(planned, "Legs", 1)[0] == ("barbell-squat", 3, 6)


def test_changed_steps_for_every_week(planned):
    s = find(planned, "Easy run")["id"]
    r = planned.put(f"/api/workouts/{s}/plan", json={"steps": [{"kind": "work", "zone": 2, "minutes": 25}]})
    assert r.json()["everyWeek"] is True
    post(planned, f"/sessions/{s}/every-week")
    assert find(planned, "Easy run", 1)["minutes"] == 25


def test_a_shorter_session_says_how_long_it_is(planned):
    s = planned.get(f"/api/sessions/{find(planned, 'Legs')['id']}").json()
    body = {"minutes": 20, "exercises": [{"id": s["exercises"][0]["id"], "sets": 2, "reps": 6}]}
    assert planned.put(f"/api/sessions/{s['id']}/plan", json=body).json()["minutes"] == 20
    assert find(planned, "Legs")["minutes"] == 20


# ---- training days ------------------------------------------------------------------------------------------
def training_day(c, day_, on, *workouts):
    return post(c, "/plan/training-day", day=day_, on=on, workouts=list(workouts))


def days_on(c):
    return [d["day"] for d in c.get("/api/profile/availability").json()["days"] if d["on"]]


def test_a_day_switched_off_moves_its_workout_everywhere(planned):
    before = [plan_of(planned, w) for w in (0, 1)]
    was = days_on(planned)
    said = training_day(planned, "Thu", False, {"kind": "endurance", "title": "Easy run", "to": "Fri"})
    assert said["message"] == "Thursday stays free from now on."
    for w in (0, 1, 3):
        assert plan_of(planned, w)["thu"] == [] and plan_of(planned, w)["fri"] == [("endurance", "Easy run")]
    assert "Thu" not in days_on(planned)
    assert planned.get("/api/plan/week").json()["stale"] is False
    undo(planned, said)
    assert [plan_of(planned, w) for w in (0, 1)] == before and days_on(planned) == was


def test_its_new_day_is_over_this_week(planned, monday, monkeypatch):
    at(monkeypatch, monday + dt.timedelta(days=2))
    training_day(planned, "Thu", False, {"kind": "endurance", "title": "Easy run", "to": "Mon"})
    assert plan_of(planned)["thu"] == [("endurance", "Easy run")]  # nothing is lost this week
    assert plan_of(planned, 1)["mon"] == [("endurance", "Easy run")] and plan_of(planned, 1)["thu"] == []


def test_left_out_for_good(planned):
    training_day(planned, "Thu", False, {"kind": "endurance", "title": "Easy run"})
    assert plan_of(planned)["thu"] == plan_of(planned, 2)["thu"] == []
    assert planned.get("/api/program").json()["program"]["split"] == "2 gym"


def test_a_week_agreed_with_the_coach_follows_too(planned, use, monday):
    chat(planned, use, only(week(monday, tue=[gym("Legs", LEGS, minutes=30)]), monday, 1))
    assert planned.post("/api/coach/proposal/confirm").json()["ok"]
    said = training_day(planned, "Thu", False, {"kind": "endurance", "title": "Easy run", "to": "Fri"})
    assert plan_of(planned)["fri"] == [("endurance", "Easy run")] and plan_of(planned)["thu"] == []
    assert find(planned, "Legs")["minutes"] == 30
    undo(planned, said)
    assert plan_of(planned)["thu"] == [("endurance", "Easy run")] and find(planned, "Legs")["minutes"] == 30


def test_a_day_without_a_workout_leaves_the_plan_as_it_is(planned):
    training_day(planned, "Sun", True)
    assert "Sun" in days_on(planned) and planned.get("/api/plan/week").json()["stale"] is False


# ---- days off ---------------------------------------------------------------------------------------------------
def off(c, first, last, status=200, **more):
    return post(c, "/plan/days-off", status, first=first, last=last, **more)


def test_days_off_show_first_and_then_fit_the_week(planned, monday):
    setup(planned)  # Mon, Tue, Thu, Sat
    before = plan_of(planned)
    look = off(planned, day(monday, 1), day(monday, 3), dry=True)
    assert plan_of(planned) == before and planned.get("/api/plan/days-off").json() == []
    said = off(planned, day(monday, 1), day(monday, 3))
    assert said["changes"] == look["changes"]
    assert [(c["title"], c["to"] or c["note"]) for c in said["changes"]] == [
        ("Legs", f"Mon {monday.day}"), ("Easy run", "left out")]
    after = plan_of(planned)
    assert after["mon"] == [("strength", "Legs")] and after["tue"] == after["wed"] == after["thu"] == []
    assert planned.get("/api/plan/week").json()["days"][2]["off"] == "nothing"
    assert plan_of(planned, 1) == before  # the week after is a normal one
    editor(planned, name="Changed")
    assert plan_of(planned) == after
    off(planned, day(monday, 2), day(monday, 2), 409)
    entry = planned.get("/api/plan/days-off").json()[0]
    assert entry["id"] == said["id"] and entry["allow"] == "nothing"
    assert planned.delete(f"/api/plan/days-off/{entry['id']}").status_code == 204
    assert plan_of(planned) == before and planned.get("/api/plan/days-off").json() == []


def test_a_trip_over_two_weeks_and_a_new_program_keeps_it_free(planned, monday):
    planned.post("/api/profile/own-activities", json={"title": "Dance class", "repeat": "weekly", "day": "Fri", "minutes": 60,
                                                      "intensity": "moderate", "loads": []})
    said = off(planned, day(monday, 3), day(monday, 8))
    assert ("Dance class", "left out") in [(c["title"], c["note"]) for c in said["changes"]]
    assert plan_of(planned)["fri"] == [] and plan_of(planned, 1)["fri"] == [("other", "Dance class")]
    assert planned.post("/api/sample-plans/first-steps/start", json={"days": [0, 3], "weeks": 4}).status_code == 200
    assert plan_of(planned)["thu"] == plan_of(planned)["sat"] == plan_of(planned, 1)["mon"] == []
    planned.delete(f"/api/plan/days-off/{said['id']}")  # another program now: its weeks are filled
    assert plan_of(planned)["thu"] != [] and plan_of(planned)["fri"] == [("other", "Dance class")]


def test_only_stretching_and_the_coach_knows(fresh, use, monday, monkeypatch):
    at(monkeypatch, monday)
    every_day(fresh)
    plan(fresh, use, week(monday, tue=[gym("Legs", LEGS)], wed=[STRETCH]))
    off(fresh, day(monday, 1), day(monday, 2), allow="stretch")
    got = plan_of(fresh)
    assert got["wed"][0][0] == "mobility" and got["tue"] == []
    fake = use([[call("propose_week_plan", only(week(monday, tue=[run()]), monday, 1))], "ok"])
    fresh.post("/api/coach/messages", json={"text": "Put my run on Tuesday"})
    assert '"days_off"' in fake.calls[0]["system"].context
    assert "only a stretch" in fake.calls[1]["messages"][-1].tool_results[0].content


# ---- training on top of the plan ---------------------------------------------------------------------------------
def test_one_more_like_a_planned_one(planned, monday):
    s = post(planned, "/plan/train-now", copy_of=find(planned, "Upper body", 1)["id"])
    assert s["detail"] == "session" and ("strength", "Upper body") in plan_of(planned)["mon"]
    editor(planned, name="Changed")
    got = plan_of(planned)
    assert ("strength", "Upper body") in got["mon"] and got["sat"] == [("strength", "Upper body")]
    assert "everyWeek" not in planned.get(f"/api/sessions/{s['id']}").json()
    delete(planned, s["id"])
    assert plan_of(planned)["mon"] == []


def test_a_session_of_ones_own_also_without_any_plan(fresh, monday, monkeypatch):
    at(monkeypatch, monday)
    s = post(fresh, "/plan/train-now", title="Quick arms", exercises=[{"id": "bench-press", "sets": 3, "reps": 8}])
    view = fresh.get(f"/api/sessions/{s['id']}").json()
    assert view["title"] == "Quick arms" and view["exercises"][0]["sets"] == 3 and view["date"] == day(monday, 0)
    assert view["unplanned"] is True
    post(fresh, "/plan/train-now", 422)
    post(fresh, "/plan/train-now", 409, exercises=[{"id": "no-such", "sets": 3, "reps": 8}])
    assert len(sessions(fresh)) == 1


def test_one_that_began_empty_goes_when_it_is_stopped(planned, monday):
    before = plan_of(planned)
    s = post(planned, "/plan/train-now", title="Gym session", exercises=[{"id": "bench-press", "sets": 3, "reps": 8}])["id"]
    post(planned, f"/sessions/{s}/sets", exercise="bench-press", set=1, weight=40, reps=8)
    post(planned, f"/sessions/{s}/stop", 204)
    assert plan_of(planned) == before
    post(planned, f"/sessions/{s}/stop", 404)
    legs = find(planned, "Legs")["id"]  # a planned one stays
    post(planned, f"/sessions/{legs}/stop", 204)
    assert plan_of(planned) == before


# ---- without a watch ----------------------------------------------------------------------------------------------
def log(c, title, date, status=200, **more):
    return post(c, "/activities/log", status, title=title, date=date, minutes=more.pop("minutes", 60), **more)


def test_a_hike_last_week_and_a_run_that_was_planned(planned, monday):
    said = log(planned, "Hike with friends", day(monday, -1), minutes=180, intensity="easy")
    items = planned.get("/api/activities/weeks").json()[1]["items"]
    assert items[0]["title"] == "Hike with friends" and items[0]["sport"] == "hike" and items[0]["kind"] == "endurance"
    assert planned.delete(f"/api/activities/{said['id']}").status_code == 204
    log(planned, "Hike", day(monday, 1), 409)
    log(planned, "Hike", day(monday, -70), 409)


@pytest.mark.parametrize(("title", "kind", "sport"), [
    ("Langlauf", "endurance", "ski"), ("Laufen", "endurance", "run"), ("Velotour", "endurance", "ride"),
    ("Yoga", "mobility", "yoga"), ("Football", "other", "football"), ("Krafttraining", "strength", "gym"), ("Badetag", "other", "")])
def test_what_it_was_is_read_from_its_name(title, kind, sport):
    from app.services import sports
    s = sports.find(title) or {"kind": "other", "key": ""}
    assert (s["kind"], s["key"]) == (kind, sport)


def test_it_ticks_off_the_planned_one(planned, monday, monkeypatch):
    at(monkeypatch, monday + dt.timedelta(days=4))
    said = log(planned, "Run", day(monday, 3), minutes=35)
    assert said["message"] == "Counts as “Easy run” in your plan."
    assert find(planned, "Easy run")["status"] == "done"
    planned.delete(f"/api/activities/{said['id']}")
    assert find(planned, "Easy run")["status"] == "planned"


def test_nobody_else_can_touch_it(planned, make_user, monday):
    s = find(planned, "Legs")["id"]
    said = move(planned, "Legs", day(monday, 2))
    make_user("other", "other-password")
    planned.post("/api/auth/logout")
    planned.post("/api/auth/login", json={"username": "other", "password": "other-password"})
    post(planned, "/plan/move", 404, id=s, to=day(monday, 3))
    post(planned, f"/sessions/{s}/every-week", 404)
    post(planned, "/plan/train-now", 404, copy_of=s)
    post(planned, "/plan/undo", 409, id=said["undo"])


def test_a_plan_put_back_after_its_gym_was_deleted(planned, monday):
    """The days before the change remember their gym; one deleted since must not stop them from coming back."""
    setup(planned)
    for name in ("City Gym", "Home"):
        planned.post("/api/gyms", json={"name": name})
    before = plan_of(planned)
    city, home = planned.get("/api/gyms").json()
    said = off(planned, day(monday, 1), day(monday, 3))
    planned.delete(f"/api/gyms/{city['id']}")
    assert planned.delete(f"/api/plan/days-off/{said['id']}").status_code == 204
    assert plan_of(planned) == before
    assert planned.get(f"/api/sessions/{find(planned, 'Legs')['id']}").json()["gym"] == "Home"
    said = move(planned, "Legs", day(monday, 2))
    planned.delete(f"/api/gyms/{home['id']}")
    undo(planned, said)
    assert plan_of(planned) == before


def test_odd_input_is_refused_in_words_and_never_an_error(planned, monday):
    """An address with a week far away, a time that does not exist, one more of a workout that is no training plan entry."""
    assert planned.get("/api/plan/week?offset=99999999").status_code == 422
    assert planned.get("/api/plan/week?offset=-3").status_code == 200
    late = {"title": "Yoga", "day": "Mon", "minutes": 60, "intensity": "easy", "time": "99:99"}
    assert planned.post("/api/profile/own-activities", json=late).status_code == 422
    assert planned.post("/api/profile/own-activities", json=late | {"time": "19:30"}).status_code in (200, 201)
    post(planned, "/activities/log", title="Football", sport="Football", date=day(monday, 0), minutes=60, intensity="hard")
    logged = next(s for d in planned.get("/api/plan/week").json()["days"] for s in d["sessions"] if s["title"] == "Football")
    assert planned.post("/api/plan/train-now", json={"copy_of": logged["id"]}).status_code < 500
