"""What the Android app's home screen widgets show for the days from today on."""
import datetime as dt

from tests.test_done_early import at, find, finish, planned  # noqa: F401
from tests.test_planning import fresh, monday, use  # noqa: F401


def days(c):
    r = c.get("/api/widget")
    assert r.status_code == 200, r.text
    return r.json()["days"]


def test_every_day_from_today_on(planned, monday):  # noqa: F811
    mon, tue, wed, thu, *_ = got = days(planned)
    assert [d["date"] for d in got] == [(monday + dt.timedelta(days=i)).isoformat() for i in range(14)]
    assert (mon["state"], mon["title"], mon["meta"]) == ("rest", "Rest day", "Next: tomorrow, Legs")
    assert [d["kind"] for d in (mon, tue, wed, thu)] == ["rest", "strength", "rest", "endurance"]
    legs, easy = find(planned, "Legs")["id"], find(planned, "Easy run")["id"]
    assert mon["button"]["href"] == f"#/preview/{legs}"
    assert mon["quick"] == {"label": "Training", "sub": "See your week", "href": "#/today", "starts": False}

    # a gym session: a tap looks at it, only the button starts it
    assert (tue["state"], tue["title"], tue["href"]) == ("open", "Legs", f"#/preview/{legs}")
    assert tue["button"] == {"label": "Start session", "href": f"#/session/{legs}"}
    assert tue["quick"] == {"label": "Start", "sub": "Legs", "href": f"#/session/{legs}", "starts": True}
    assert tue["meta"].endswith("exercises") and tue["look"]["exercises"][0]["pattern"]
    assert wed["meta"] == "Next: tomorrow, Easy run"

    # a run is only opened: its clock runs on the watch
    assert (thu["meta"], thu["short"], thu["href"]) == ("40 min · Run", "40 min", f"#/workout/{easy}")
    assert thu["button"] == {"label": "Open workout", "href": f"#/workout/{easy}"}


def test_done_then_the_next_one(planned, monday, monkeypatch):  # noqa: F811
    tuesday = monday + dt.timedelta(days=1)
    at(monkeypatch, tuesday)
    s = finish(planned, "Legs")
    today = days(planned)[0]
    assert (today["state"], today["tag"], today["meta"]) == ("done", "Done today", "Next: Thu, Easy run")
    assert today["button"]["href"] == f"#/done/{s['id']}" and today["picture"] == "done" and today["kind"] == "strength"


def test_own_activity_on_a_day_without_training(planned, monday):  # noqa: F811
    body = {"title": "Football", "minutes": 90, "day": "Wed", "time": "18:30", "intensity": "hard"}
    r = planned.post("/api/profile/own-activities", json=body)
    assert r.status_code in (200, 201), r.text
    wed = days(planned)[2]
    assert (wed["state"], wed["title"], wed["meta"], wed["button"]) == ("own", "Football", "18:30 · 1 h 30 min", None)
    assert wed["look"]["title"] == "Football" and wed["kind"] == "other" and wed["quick"]["starts"] is False


def test_own_activity_logged_today_is_done(planned, monday):  # noqa: F811
    """The same as the card on Training, which reads the week."""
    body = {"title": "Football", "minutes": 90, "day": "Mon", "time": "18:30", "intensity": "hard"}
    assert planned.post("/api/profile/own-activities", json=body).status_code in (200, 201)
    assert days(planned)[0]["state"] == "own"
    r = planned.post("/api/activities/log", json={"title": "Football", "minutes": 80, "date": monday.isoformat(), "intensity": "hard"})
    assert r.status_code in (200, 201), r.text
    today = days(planned)[0]
    assert (today["state"], today["title"]) == ("done", "Football")
    week = planned.get("/api/plan/week").json()["days"][0]["sessions"]
    assert [(s["title"], s["status"]) for s in week] == [("Football", "done")]


def test_nothing_planned(fresh):  # noqa: F811
    today = days(fresh)[0]
    assert (today["state"], today["title"]) == ("empty", "Nothing planned")


def test_without_the_coach(planned):  # noqa: F811
    assert planned.get("/api/widget").json()["coach"] is True
    assert planned.put("/api/ai/settings", json={"mode": "manual"}).status_code == 200
    assert planned.get("/api/widget").json()["coach"] is False
