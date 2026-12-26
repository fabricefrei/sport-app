"""The list of sports (data/seed/sports.json, services/sports.py) and what was logged by hand as a workout of its week."""
import datetime as dt
import json
import re
import shutil
import subprocess
import sys
from pathlib import Path

import pytest
from sqlalchemy import select, text

from app.models import Activity, PlannedSession
from app.services import clock, health_connect, sports, training_base
from tests.test_by_hand import log
from tests.test_garmin import START, FakeGarmin, garmin, item, user  # noqa: F401
from tests.test_health_export import add, always, items, weigh, workouts

ROOT = Path(__file__).resolve().parents[2]
NAMES = {"Snowboard": "snowboard", "Snowboarden mit Anna": "snowboard", "Ski": "downhill", "Skifahren": "downhill", "Langlauf": "ski",
         "Skitour": "ski", "Beachvolleyball": "beach_volleyball", "Tischtennis": "table_tennis", "Tennis": "tennis",
         "Fussball": "football", "Hallenfussball": "football", "American football": "american_football", "Velotour": "ride",
         "Bergwanderung": "hike", "Kinderballett": "ballet", "Rope skipping": "jump_rope", "Gymnastics class": "gymnastics",
         "Krafttraining": "gym", "Kletterhalle": "climbing", "resort_skiing_snowboarding_ws": "downhill",
         "stand_up_paddleboarding": "sup", "lap_swimming": "swim", "mountain_biking": "ride", "Runde mit dem Hund": None,
         "Wettkampf": None, "Lange Distanz": None, "": None}


def key(name):
    s = sports.find(name)
    return s and s["key"]


def test_the_list_is_whole():
    icons = set(re.findall(r'<symbol id="([^"]+)"', (ROOT / "frontend/assets/icons/tabler.svg").read_text()))
    known = sports.all_sports()
    for k, s in known.items():
        assert s["kind"] in ("endurance", "mobility", "strength", "other") and s["icon"] in icons, k
        assert 1.5 <= s["met"] <= 12 and 0 < s.get("part", 1) <= 1 and s.get("like", "run") in known, k
        assert s["health"] in health_connect.TYPES or s["health"] == 58, k
        assert key(s["name"]) == key(s["de"]) == k
    sys.path.insert(0, str(ROOT / "scripts"))
    import build_sports
    assert build_sports.OUT.read_text(encoding="utf-8") == build_sports.text(), "run scripts/build_sports.py"


def test_names_are_read_in_both_languages():
    assert {n: key(n) for n in NAMES} == NAMES


@pytest.mark.skipif(not shutil.which("node"), reason="needs node")
def test_the_phone_reads_them_the_same_way():
    script = f"""
      import {{ findSport }} from '{(ROOT / "frontend/js/utils/sports.js").as_uri()}';
      console.log(JSON.stringify({json.dumps(list(NAMES))}.map((n) => findSport(n)?.key ?? null)));
    """
    out = subprocess.run(["node", "--input-type=module", "-e", script], capture_output=True, text=True, check=True)
    assert json.loads(out.stdout) == list(NAMES.values())


# ---- in the plan -------------------------------------------------------------------------------------------------
def day_of(c, date, offset):
    week = c.get(f"/api/plan/week?offset={offset}").json()
    return week, next(d["sessions"] for d in week["days"] if d["iso"] == date.isoformat())


@pytest.mark.parametrize("ago", [0, 1, 5, 12, 40])
def test_a_day_of_snowboarding_stands_on_its_day(client, user, ago):  # noqa: F811
    date = clock.today() - dt.timedelta(days=ago)
    offset = (clock.monday(date) - clock.monday(clock.today())).days // 7
    before, _ = day_of(client, date, offset)
    said = log(client, "Snowboard", date.isoformat(), minutes=420, intensity="hard")
    week, there = day_of(client, date, offset)
    [s] = there
    assert (s["title"], s["sport"], s["kind"], s["status"], s["minutes"], s["logged"], s["activityId"], s["intensity"]) == (
        "Snowboard", "snowboard", "other", "done", 420, True, said["id"], "hard")
    assert week["count"] == {k: n + 1 for k, n in before["count"].items()}
    assert week["planned"] == before["planned"] is False  # a week without a plan still says so
    if ago < 28:
        assert sum(w["done"] for w in client.get("/api/progress/goals").json()["weeks"]) == 1
    assert client.delete(f"/api/activities/{said['id']}").status_code == 204
    assert day_of(client, date, offset)[1] == []


def test_a_long_day_never_begins_the_day_before(client, user):  # noqa: F811
    from app.db import SessionLocal
    log(client, "Hike", clock.today().isoformat(), minutes=1440)
    log(client, "Hike", (clock.today() - dt.timedelta(days=1)).isoformat(), minutes=600)
    with SessionLocal() as db:
        starts = [clock.local(a.start).date() for a in db.scalars(select(Activity).order_by(Activity.start))]
    assert starts == [clock.today() - dt.timedelta(days=1), clock.today()]


def test_the_fixed_class_of_that_day_shows_once(client, user):  # noqa: F811
    date = clock.today()
    client.post("/api/profile/own-activities", json={"title": "Ballet class", "repeat": "weekly", "day": f"{date:%a}",
                                                     "minutes": 90, "intensity": "moderate"})
    log(client, "Ballett", date.isoformat(), minutes=75)
    _, there = day_of(client, date, 0)
    assert [(s["title"], s["status"]) for s in there] == [("Ballett", "done")]


def test_the_coach_reads_it(client, user):  # noqa: F811
    from app.ai.context import build_context
    from app.db import SessionLocal
    from app.models import User
    from app.services import coach
    log(client, "Snowboard", clock.today().isoformat(), minutes=420, intensity="hard")
    with SessionLocal() as db:
        u = db.get(User, user)
        ctx, _ = build_context(coach.raw_context(db, u))
        [s] = ctx["recent_sessions"]
        assert s["sport"] == "snowboard" and s["intensity"] == "hard" and s["minutes"] == 420
        base = training_base.summary(db, u)
        assert base["sports"][0]["sport"] == "snowboard"
        assert base["endurance_minutes_a_week"] == 294  # a third of it is riding, hard counts twice


def test_the_watch_takes_its_place_later(client, user, garmin):  # noqa: F811
    from app.db import SessionLocal
    from app.models import User
    from app.services import garmin_sync
    date = clock.local(START).date()
    log(client, "Snowboard", date.isoformat(), minutes=300)
    log(client, "Yoga", date.isoformat(), minutes=30)
    with SessionLocal() as db:
        garmin_sync.sync(db, db.get(User, user), FakeGarmin([item(type_key="resort_skiing_snowboarding_ws")]))
        rows = {s.title: [a.source for a in db.scalars(select(Activity).where(Activity.matched_session_id == s.id))]
                for s in db.scalars(select(PlannedSession))}
        assert rows == {"Snowboard": ["garmin"], "Yoga": ["manual"]}
        assert db.scalar(select(text("count(*)")).select_from(Activity)) == 2


def test_a_recording_of_another_sport_leaves_it_alone(client, user, garmin):  # noqa: F811
    from app.db import SessionLocal
    from app.models import User
    from app.services import garmin_sync
    log(client, "Hike", clock.local(START).date().isoformat(), minutes=300)
    with SessionLocal() as db:
        garmin_sync.sync(db, db.get(User, user), FakeGarmin([item(type_key="road_biking")]))
        assert sorted((a.source, a.matched_session_id is None) for a in db.scalars(select(Activity))) == [
            ("garmin", True), ("manual", False)]


# ---- its calories ------------------------------------------------------------------------------------------------
def test_a_day_last_week_goes_out_for_that_day(client, user):  # noqa: F811
    from app.db import SessionLocal
    weigh(user)
    date = clock.today() - dt.timedelta(days=9)
    said = log(client, "Snowboard", date.isoformat(), minutes=420)
    log(client, "Volleyball", date.isoformat(), minutes=120)
    [w, _] = sorted(workouts(client), key=lambda w: w["title"])
    assert w["session"] == said["session"] and w["rule"] is None and w["state"] == "off" and w["kind"] == "Other workouts"
    always(client, "other")
    for x in workouts(client):
        client.put(f"/api/integrations/health/export/{x['id']}", json={"share": True})
    assert {x["state"] for x in workouts(client)} == {"waiting"}  # a day for the watch's recording
    with SessionLocal() as db:
        for a in db.scalars(select(Activity)):
            a.created_at = clock.now() - dt.timedelta(days=2)
        db.commit()
    out = {x["title"]: x for x in items(client)}
    assert out["Snowboard"]["kcal"] == 1039 and out["Snowboard"]["type"] == 39 and out["Snowboard"]["byHand"]
    spans = sorted((dt.datetime.fromisoformat(x["start"]), dt.datetime.fromisoformat(x["end"])) for x in out.values())
    assert spans[0][1] <= spans[1][0] and {clock.local(t).date() for span in spans for t in span} == {date}


def test_easy_counts_less_hard_not_more(client, user):  # noqa: F811
    weigh(user)
    date = (clock.today() - dt.timedelta(days=3)).isoformat()
    for hard in ("easy", "moderate", "hard"):
        log(client, f"Tennis {hard}", date, minutes=60, intensity=hard)
    assert {w["title"]: w["kcal"] for w in workouts(client)} == {"Tennis easy": 300, "Tennis moderate": 400, "Tennis hard": 400}


# ---- logged before 2026-12-26 --------------------------------------------------------------------------------------
def test_the_migration_puts_older_ones_into_their_week(client, user):  # noqa: F811
    import importlib.util

    from alembic.migration import MigrationContext
    from alembic.operations import Operations

    from app.db import get_engine
    start = clock.at(clock.today() - dt.timedelta(days=8), 0, 30)
    add(Activity(user_id=user, kind="other", title="Snowboard", start=start, minutes=300, source="manual",
                 metrics={"by_hand": True, "duration_s": 18000, "sport": "", "intensity": "moderate"}),
        Activity(user_id=user, kind="endurance", title="Run", start=start, minutes=30, source="garmin", external_id="1", metrics={}))
    spec = importlib.util.spec_from_file_location("m24", ROOT / "backend/migrations/versions/0024_logged_workouts.py")
    m = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(m)
    with get_engine().begin() as conn, Operations.context(MigrationContext.configure(conn)):
        m.upgrade()
    offset = (clock.monday(clock.local(start).date()) - clock.monday(clock.today())).days // 7
    [s] = day_of(client, clock.local(start).date(), offset)[1]
    assert s["title"] == "Snowboard" and s["logged"] and s["activityId"] and s["status"] == "done"
    with get_engine().begin() as conn, Operations.context(MigrationContext.configure(conn)):
        m.downgrade()
    assert day_of(client, clock.local(start).date(), offset)[1] == []


# ---- a sport of one's own ------------------------------------------------------------------------------------------
LASER = {"name": "Lasertag", "kind": "other", "effort": "hard", "icon": "target"}


def test_an_own_sport_is_known_everywhere(client, user):  # noqa: F811
    from app.db import SessionLocal
    from app.models import User
    from app.services import coach
    weigh(user)
    view = client.post("/api/sports", json=LASER).json()
    assert view["own"] == [LASER | {"key": "own-lasertag"}] and view["kcal"]["own-lasertag"] == 480 and view["kg"] == 80
    assert view["kcal"]["snowboard"] < view["kcal"]["football"]
    date = (clock.today() - dt.timedelta(days=2)).isoformat()
    log(client, "Lasertag with Tom", date, minutes=60)
    [w] = workouts(client)
    assert w["kcal"] == 480
    week, there = day_of(client, dt.date.fromisoformat(date), (clock.monday(dt.date.fromisoformat(date)) - clock.monday(clock.today())).days // 7)
    assert there[0]["sport"] == "own-lasertag" and there[0]["title"] == "Lasertag with Tom"
    with SessionLocal() as db:
        u = db.get(User, user)
        assert coach.recent_sessions(db, u, 14)[0]["sport"] == "lasertag"
        assert training_base.summary(db, u)["sports"][0]["sport"] == "lasertag"
    # changed or deleted later, what was done stays what it was
    assert client.put("/api/sports/own-lasertag", json=LASER | {"name": "Laser", "effort": "light"}).status_code == 200
    assert workouts(client)[0]["kcal"] == 480
    assert client.delete("/api/sports/own-lasertag").json()["own"][0]["hidden"] is True
    assert workouts(client)[0]["kcal"] == 480
    log(client, "Laser", date, minutes=60)
    assert sorted(w["kcal"] for w in workouts(client)) == [240, 480]  # unknown again: a guess
    assert "hidden" not in client.post("/api/sports/own-lasertag/restore").json()["own"][0]


def test_what_an_own_sport_may_not_be(client, user):  # noqa: F811
    for name in ("Snowboard", "fussball", "  ", "x"):
        assert client.post("/api/sports", json=LASER | {"name": name}).status_code == 422, name
    assert client.post("/api/sports", json=LASER).status_code == 201
    assert client.post("/api/sports", json=LASER | {"name": "laser-tag"}).status_code == 201
    again = client.post("/api/sports", json=LASER | {"name": "LASERTAG"})
    assert again.status_code == 422 and "already" in again.json()["detail"]
    assert client.put("/api/sports/own-nothing", json=LASER | {"name": "Parkour"}).status_code == 404
    assert client.delete("/api/sports/own-nothing").status_code == 404
    client.delete("/api/sports/own-lasertag")
    keys = [s["key"] for s in client.post("/api/sports", json=LASER).json()["own"]]
    assert keys == ["own-lasertag", "own-laser-tag", "own-lasertag-2"]
    assert client.post("/api/sports/own-lasertag/restore").status_code == 422  # the name is taken by now


def test_only_its_owner_sees_it(client, user, make_user):  # noqa: F811
    client.post("/api/sports", json=LASER)
    name, password = make_user("berta", "berta-pw-1", "Berta")
    client.post("/api/auth/login", json={"username": name, "password": password})
    assert client.get("/api/sports").json()["own"] == []
    log(client, "Lasertag", clock.today().isoformat(), minutes=60)
    assert client.get("/api/plan/week").json()["days"][clock.today().weekday()]["sessions"][0].get("sport", "") == ""


def test_a_recording_without_a_sport_takes_the_own_one(client, user, garmin):  # noqa: F811
    from app.db import SessionLocal
    from app.models import User
    from app.services import garmin_sync
    client.post("/api/sports", json=LASER)
    log(client, "Lasertag", clock.local(START).date().isoformat(), minutes=60)
    with SessionLocal() as db:
        garmin_sync.sync(db, db.get(User, user), FakeGarmin([item(type_key="tennis_v2")]))
        assert len(db.scalars(select(Activity)).all()) == 2
        garmin_sync.sync(db, db.get(User, user), FakeGarmin([item(gid=222, type_key="other")]))
        assert [a.source for a in db.scalars(select(Activity).where(Activity.matched_session_id.is_not(None)))] == ["garmin"]
