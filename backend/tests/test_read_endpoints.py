"""Every GET in tests/contract/index.json answers from the database with the contract's shape.

Shape = same dict keys and same JSON types (int and float count as one "number"). A top-level object and
its nested objects must have exactly the contract's keys; list items are checked against all contract items
at that path pooled together, so optional keys are allowed. Text and numbers may differ."""
import datetime as dt
import json
from pathlib import Path

import pytest

from app.services import clock

CONTRACT = Path(__file__).parent / "contract"
GETS = {k.split(" ", 1)[1]: v for k, v in json.loads((CONTRACT / "index.json").read_text()).items()
        if k.startswith("GET ")}


def kind(v):
    if v is None:
        return "null"
    if isinstance(v, bool):
        return "bool"
    if isinstance(v, (int, float)):
        return "number"  # int and float are one type: JSON has no difference
    return type(v).__name__


def schema(samples: list):
    """What the contract allows at one place. Samples are all the contract values found there: one
    for a plain field, many for list items (all items of all lists at that path are pooled, so keys that
    only some items carry, such as `today`, `garmin` or `focus`, become optional)."""
    node: dict = {"kinds": {kind(v) for v in samples}}
    dicts = [v for v in samples if isinstance(v, dict)]
    if dicts:
        node["required"] = set.intersection(*(set(d) for d in dicts))
        node["fields"] = {k: schema([d[k] for d in dicts if k in d]) for k in {k for d in dicts for k in d}}
    items = [i for v in samples if isinstance(v, list) for i in v]
    if items:
        node["items"] = schema(items)
    return node


def check(actual, node, path="$"):
    # null is only accepted where the contract has a null at that place (calendar days without a session)
    assert kind(actual) in node["kinds"], f"{path}: {kind(actual)} not in {sorted(node['kinds'])}"
    if isinstance(actual, dict):
        assert node["required"] <= actual.keys() <= node["fields"].keys(), (
            f"{path}: keys {sorted(actual)} vs {sorted(node['required'])}..{sorted(node['fields'])}")
        for k, v in actual.items():
            check(v, node["fields"][k], f"{path}.{k}")
    elif isinstance(actual, list) and "items" in node:
        for i, v in enumerate(actual):
            check(v, node["items"], f"{path}[{i}]")


@pytest.fixture
def demo(client, make_user, monkeypatch, tmp_path):
    """A logged-in user with the test week (tests/fixtures), plus a second user with nothing. Today is the
    week's Saturday, the day of its open gym session, whatever the real weekday is."""
    from app.config import get_settings
    from app.db import SessionLocal
    from app.models import User
    from tests.fixtures.training_week import fill_week, pin_today
    from sqlalchemy import select

    monkeypatch.setattr(get_settings(), "garmin_data_dir", str(tmp_path))
    pin_today(monkeypatch)
    username, password = make_user()
    with SessionLocal() as db:
        fill_week(db, db.scalar(select(User).where(User.username == username)))
    make_user("other", "other-pw", "Other")
    assert client.post("/api/auth/login", json={"username": username, "password": password}).status_code == 200
    return client


@pytest.mark.parametrize("path", sorted(GETS))
def test_get_matches_contract(demo, path):
    if path == "/api/backup":
        assert demo.post(path).status_code == 200  # the worker made one
    r = demo.get(path)
    assert r.status_code == 200, r.text
    check(r.json(), schema([json.loads((CONTRACT / GETS[path]).read_text())]))


def test_every_contract_get_is_covered():
    assert len(GETS) == 34


@pytest.mark.parametrize("path", sorted(GETS))
def test_requires_login(client, path):
    assert client.get(path).status_code == 401


def test_unknown_slugs_are_404(demo):
    for path in ("/api/sessions/nope", "/api/sessions/nope/result", "/api/workouts/nope", "/api/exercises/nope",
                 "/api/exercises/nope/media", "/api/sessions/stretch-sun/result", "/api/workouts/gym-full"):
        assert demo.get(path).status_code == 404, path


def test_other_user_cannot_read_a_session(demo):
    assert demo.get("/api/sessions/gym-full").status_code == 200
    demo.post("/api/auth/logout")
    assert demo.post("/api/auth/login", json={"username": "other", "password": "other-pw"}).status_code == 200
    for path in ("/api/sessions/gym-full", "/api/sessions/gym-full/result", "/api/workouts/run-vo2",
                 "/api/exercises/squat"):  # exercises are shared: still readable, history is empty
        expected = 200 if path.endswith("squat") else 404
        assert demo.get(path).status_code == expected, path
    assert demo.get("/api/exercises/squat").json()["history"] == []
    assert demo.get("/api/profile").json()["focusNotes"] == []
    assert demo.get("/api/gyms").json() == []
    week = demo.get("/api/plan/week").json()
    assert all(d["sessions"] == [] for d in week["days"])


def test_plan_week_is_the_real_current_week(demo):
    today = clock.today()
    week = demo.get("/api/plan/week").json()
    monday = today - dt.timedelta(days=today.weekday())
    assert [d["date"] for d in week["days"]] == [str((monday + dt.timedelta(days=i)).day) for i in range(7)]
    assert sum(1 for d in week["days"] if d.get("today")) == 1
    nxt = demo.get("/api/plan/week?offset=1").json()
    assert nxt["offset"] == 1 and [d["day"] for d in nxt["days"]][0] == "Mon" and len(nxt["days"]) == 7
    assert [d["date"] for d in nxt["days"]][0] == str((monday + dt.timedelta(days=7)).day)


def test_seed_twice_replaces_instead_of_duplicating(demo):
    from app.db import SessionLocal
    from app.models import User
    from tests.fixtures.training_week import fill_week
    from sqlalchemy import select

    def week():  # own activities get new row ids with a new seed; everything else must be the same
        data = demo.get("/api/plan/week").json()
        for d in data["days"]:
            for s in d["sessions"]:
                s["id"] = "own" if s["id"].startswith("own-") else s["id"]
        return data

    before = week()
    with SessionLocal() as db:
        fill_week(db, db.scalar(select(User).where(User.username == "alex")))
    assert week() == before


def test_coach_view_shows_what_would_be_sent(demo):
    view = demo.get("/api/coach/view").json()
    assert view["provider"] == "Claude (Anthropic API)" and view["leavesNetwork"] is True
    text = json.dumps(view["sent"])
    assert "Your goal" in text and "Focus notes" in text
    sample = json.loads(view["sample"])
    assert "Alex" not in view["sample"] and "name" not in sample
    assert sample["goal"].startswith("I want to focus on health")


def test_ai_providers_never_return_keys(demo, monkeypatch):
    from app.config import get_settings

    monkeypatch.setenv("ANTHROPIC_API_KEY", "sk-ant-secret-value")
    get_settings.cache_clear()
    try:
        body = demo.get("/api/ai/providers").text
    finally:
        monkeypatch.undo()
        get_settings.cache_clear()
    assert "sk-ant-secret-value" not in body and "Key set" in body


def test_today_marks_the_real_day(demo, monkeypatch):
    monday = clock.monday(clock.today())
    monkeypatch.setattr(clock, "today", lambda: monday + dt.timedelta(days=2))
    days = demo.get("/api/plan/week").json()["days"]
    assert [d["day"] for d in days if d.get("today")] == ["Wed"]


@pytest.mark.parametrize("weekday", range(7))
def test_contract_holds_on_every_weekday(client, make_user, monkeypatch, weekday):
    """Seeded and read on each weekday of a fixed week, so no day-dependent branch breaks the shape."""
    from app.db import SessionLocal
    from app.models import User
    from app.services import clock
    from tests.fixtures.training_week import fill_week
    from sqlalchemy import select

    fake = dt.date(2027, 3, 1) + dt.timedelta(days=weekday)
    monkeypatch.setattr(clock, "today", lambda: fake)
    username, password = make_user()
    with SessionLocal() as db:
        fill_week(db, db.scalar(select(User).where(User.username == username)), today=fake)
    client.post("/api/auth/login", json={"username": username, "password": password})
    for path in ("/api/plan/week", "/api/progress", "/api/progress/goals", "/api/profile", "/api/coach/view"):
        r = client.get(path)
        assert r.status_code == 200, path
        check(r.json(), schema([json.loads((CONTRACT / GETS[path]).read_text())]))


def test_fill_week_script_for_screenshots(client, make_user):
    from tests.fixtures.training_week import main

    assert main(["nobody"]) == 1
    make_user()
    assert main(["alex"]) == 0
