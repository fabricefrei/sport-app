"""Garmin import: connect with a personal API key, sync with a fake Garmin, summaries for the coach."""
import datetime as dt
import io
import json
import stat
import zipfile

import pytest
from app.integrations import garmin_api
from app.services import clock, garmin_sync
from sqlalchemy import select

from tests.integrations.fit_builder import FitBuilder, fit_seconds

START = dt.datetime.combine(clock.today() - dt.timedelta(days=1), dt.time(16, 0), tzinfo=dt.UTC)


def ride_zip(minutes=40, watts=200, hr=140, name="123_ACTIVITY.fit", stamp=(2026, 12, 1, 10, 0, 0)) -> bytes:
    """A steady ride: 1 Hz records of HR, power and speed, one lap, one session."""
    b = FitBuilder()
    b.define(0, 0, [(1, 4), (2, 4), (4, 6)]).data(0, [1, 3843, fit_seconds(START)])
    b.define(1, 20, [(253, 6), (3, 2), (7, 4), (6, 4), (0, 5), (1, 5)])
    t0 = fit_seconds(START)
    for i in range(minutes * 60):
        b.data(1, [t0 + i, hr + i // 600, watts, 8000, 47_000_000, 8_000_000])  # lat/lon must never be read
    b.define(2, 18, [(5, 2), (8, 6), (9, 6)]).data(2, [2, minutes * 60 * 1000, minutes * 60 * 800])
    out = io.BytesIO()
    with zipfile.ZipFile(out, "w") as z:
        z.writestr(zipfile.ZipInfo(name, stamp), b.build())  # a fixed file time: the same bytes on every call
    return out.getvalue()


def item(gid=111, type_key="road_biking", start=START, **extra):
    return {"activityId": gid, "activityName": "Evening ride", "startTimeGMT": start.strftime("%Y-%m-%d %H:%M:%S"),
            "activityType": {"typeKey": type_key}, "distance": 32000.0, "duration": 2400.0,
            "averageHR": 145, "activityTrainingLoad": 88.4, "deviceName": "Edge 840", **extra}


class FakeGarmin:
    def __init__(self, items=None, bad_key=False):
        self.items = items if items is not None else [item()]
        self.bad_key = bad_key
        self.downloads = []

    def token(self):
        if self.bad_key:
            raise garmin_api.GarminAuthError("refused", 401)
        return "jwt"

    def search_activities(self, start_date, end_date, *, start=0, limit=50):
        return self.items[start:start + limit]

    def download_activity(self, gid):
        self.downloads.append(gid)
        return ride_zip()

    def heart_rate_zones(self):
        return [{"sport": "DEFAULT", "zone1Floor": 100, "zone2Floor": 120, "zone3Floor": 140,
                 "zone4Floor": 155, "zone5Floor": 170}]

    def vo2max(self, lo, hi):
        return [{"calendarDate": hi.isoformat(), "generic": {"vo2MaxPreciseValue": 47.3},
                 "cycling": {"vo2MaxValue": 51}}]

    def sleep_summaries(self, lo, hi):
        return {"data": [{"calendarDate": hi.isoformat(), "sleepTimeSeconds": 27000,
                          "sleepScores": {"overall": {"value": 81}}}]}

    def hrv_summaries(self, lo, hi):
        return {"hrvSummaries": [{"calendarDate": hi.isoformat(), "lastNightAvg": 52}]}

    def daily_summaries(self, lo, hi):
        return {"data": [{"calendarDate": hi.isoformat(), "restingHeartRate": 49}]}


@pytest.fixture
def garmin(tmp_path, monkeypatch):
    from app.config import get_settings
    monkeypatch.setattr(get_settings(), "garmin_data_dir", str(tmp_path))
    fake = FakeGarmin()
    monkeypatch.setattr(garmin_sync, "make_client", lambda key: fake)
    return fake


@pytest.fixture
def user(client, make_user):
    from app.db import SessionLocal
    from app.models import User
    username, password = make_user()
    assert client.post("/api/auth/login", json={"username": username, "password": password}).status_code == 200
    with SessionLocal() as db:
        return db.scalar(select(User).where(User.username == username)).id


def garmin_card(c):
    return next(i for i in c.get("/api/integrations").json() if i["id"] == "garmin")


def test_connect_rejects_a_refused_key(client, user, garmin, tmp_path):
    garmin.bad_key = True
    r = client.put("/api/integrations/garmin", json={"apiKey": "wrong-key-123"})
    assert r.status_code == 400 and "did not accept" in r.json()["detail"]
    assert not garmin_api.key_path(tmp_path, user).exists()
    assert garmin_card(client)["ok"] is False


def test_connect_saves_key_on_volume_and_imports(client, user, garmin, tmp_path):
    r = client.put("/api/integrations/garmin", json={"apiKey": "  good-key-123 "})
    assert r.status_code == 200
    path = garmin_api.key_path(tmp_path, user)
    assert path.read_text() == "good-key-123" and stat.S_IMODE(path.stat().st_mode) == 0o600
    # the background import ran after the response (TestClient runs background tasks)
    card = garmin_card(client)
    assert card["ok"] is True and card["detail"].startswith("Last import")
    weeks = client.get("/api/activities/weeks").json()
    items = [i for w in weeks for i in w["items"]]
    assert [i["title"] for i in items] == ["Evening ride"]
    assert items[0]["source"] == "Garmin Edge 840" and "32.0 km" in items[0]["detail"]
    # the key never appears in any response or in the database
    from app.db import SessionLocal
    from app.models import Integration
    with SessionLocal() as db:
        row = db.scalar(select(Integration).where(Integration.user_id == user, Integration.kind == "garmin"))
        assert "good-key" not in json.dumps(row.data) + row.detail


def test_sync_stores_raw_files_summaries_and_daily_metrics(client, user, garmin, tmp_path):
    from app.db import SessionLocal
    from app.models import Activity, Metric, User
    with SessionLocal() as db:
        u = db.get(User, user)
        assert garmin_sync.sync(db, u, garmin)["activities"] == 1
        a = db.scalar(select(Activity).where(Activity.user_id == user))
        assert (a.kind, a.external_id, a.minutes, a.distance_km) == ("endurance", "111", 40, 32.0)
        m = a.metrics
        assert m["avg_power"] == 200 and m["normalized_power"] == 200 and m["training_load"] == 88.4
        assert m["hr_zone_minutes"]["z3"] > 0 and "hr_drift_pct" in m
        assert not any(k in json.dumps(m) for k in ("47000000", "position", "records"))  # no streams, no GPS
        metrics = {x.metric: x.value for x in db.scalars(select(Metric).where(Metric.user_id == user))}
        assert metrics == {"vo2max": 47.3, "vo2max_cycling": 51, "sleep_hours": 7.5, "sleep_score": 81,
                           "hrv": 52, "resting_hr": 49}
        # second run: nothing duplicated, recording not downloaded again
        assert garmin_sync.sync(db, u, garmin)["activities"] == 0
        assert garmin.downloads == ["111"]
        days = [x.measured_on for x in db.scalars(select(Metric).where(Metric.user_id == user, Metric.metric == "vo2max"))]
        assert len(days) == len(set(days))  # one value per day, updated in place
    folder = tmp_path / str(user) / "activities"
    assert (folder / "111.zip").read_bytes()[:2] == b"PK" and (folder / "111.json").exists()


def test_a_workout_that_reaches_garmin_days_later_is_imported(client, user, garmin, monkeypatch):
    """A watch without its phone for a week, a bike computer that waits for the Wi-Fi at home."""
    from app.db import SessionLocal
    from app.models import User
    asked = []
    search = garmin.search_activities
    garmin.search_activities = lambda since, until, **k: asked.append(since) or search(since, until, **k)
    with SessionLocal() as db:
        u = db.get(User, user)
        garmin_sync.sync(db, u, garmin)
        garmin_sync.sync(db, u, garmin)
    assert asked[-1] <= clock.today() - dt.timedelta(days=10)


def test_missing_recording_keeps_the_json_summary(client, user, garmin):
    from app.db import SessionLocal
    from app.models import Activity, User

    def broken(gid):
        raise garmin_api.GarminError("not found", 404)
    garmin.download_activity = broken
    garmin.items = [item(gid=5, type_key="strength_training")]
    with SessionLocal() as db:
        garmin_sync.sync(db, db.get(User, user), garmin)
        a = db.scalar(select(Activity).where(Activity.user_id == user))
        assert a.kind == "strength" and a.metrics["recording"] == "missing" and a.metrics["avg_hr"] == 145


def test_refused_key_during_sync_marks_error(client, user, garmin, tmp_path):
    garmin_api.write_key(tmp_path, user, "k" * 10)
    from app.db import SessionLocal
    from app.jobs import worker
    from app.models import User
    with SessionLocal() as db:
        garmin_sync.integration(db, db.get(User, user)).status = "connected"
        db.commit()

    def refused(*a, **k):
        raise garmin_api.GarminAuthError("refused", 401)
    garmin.heart_rate_zones = refused
    worker.run_once()
    card = garmin_card(client)
    assert card["status"] == "Error" and "refused the API key" in card["detail"]


def test_disconnect_forgets_key_keeps_data(client, user, garmin, tmp_path):
    client.put("/api/integrations/garmin", json={"apiKey": "good-key-123"})
    r = client.delete("/api/integrations/garmin")
    assert r.status_code == 200 and not garmin_api.key_path(tmp_path, user).exists()
    assert garmin_card(client)["ok"] is False
    assert sum(len(w["items"]) for w in client.get("/api/activities/weeks").json()) == 1


def test_coach_gets_summary_numbers_only(client, user, garmin):
    client.put("/api/integrations/garmin", json={"apiKey": "good-key-123"})
    from app.ai.context import build_context
    from app.db import SessionLocal
    from app.models import User
    from app.services.coach import raw_context
    with SessionLocal() as db:
        ctx, _ = build_context(raw_context(db, db.get(User, user)))
    ride = ctx["recent_activities"][0]
    assert ride["sport"] == "road_biking" and ride["avg_power_w"] == 200 and ride["hr_zone_minutes"]["z3"] > 0
    assert ctx["fitness"]["vo2max"] == 47.3
    sent = json.dumps(ctx)
    for never in ("sleep", "hrv", "resting_hr", "Edge", "47000000", "111"):
        assert never not in sent
    sees = client.get("/api/coach/view").json()
    assert "road_biking" in sees["sample"]
    assert any("Recorded workouts" in line for g in sees["sent"] for line in g["items"])


def test_sync_endpoint_needs_login(client):
    assert client.post("/api/integrations/garmin/sync").status_code == 401


def test_client_token_and_retry_on_429(monkeypatch):
    import base64
    import urllib.error
    payload = base64.urlsafe_b64encode(json.dumps({"exp": 9_999_999_999}).encode()).decode().rstrip("=")
    jwt = f"x.{payload}.y"
    calls = []

    class Resp(io.BytesIO):
        def __enter__(self):
            return self

        def __exit__(self, *a):
            return False

    def opener(req, timeout):
        calls.append((req.get_method(), req.full_url, dict(req.header_items())))
        if req.full_url.endswith("/token"):
            return Resp(jwt.encode())
        if len([c for c in calls if "activities" in c[1]]) == 1:
            raise urllib.error.HTTPError(req.full_url, 429, "slow down", {}, None)
        return Resp(b"[]")

    monkeypatch.setattr(garmin_api.time, "sleep", lambda s: None)
    c = garmin_api.GarminClient("secret-key", opener=opener, pause_s=0)
    assert c.search_activities(dt.date(2026, 1, 1), dt.date(2026, 1, 2)) == []
    assert calls[0][0] == "POST" and calls[0][2]["Authorization"] == "ApiKey secret-key"
    assert calls[-1][2]["Authorization"] == f"Bearer {jwt}" and "startDate=2026-01-01" in calls[-1][1]
    assert len(calls) == 3  # token, 429, retry


# ---- recordings and planned sessions, upload by hand ---------------------------------------------------
def planned_ride(user_id, day):
    from app.db import SessionLocal
    from app.models import PlannedSession
    with SessionLocal() as db:
        db.add(PlannedSession(user_id=user_id, slug="ride-1", date=day, kind="endurance", sport="ride", title="Easy ride",
                              minutes=40, status="planned", summary="", content={"steps": [{"label": "Ride", "zone": 2, "minutes": 40}]}))
        db.commit()


def test_a_recording_completes_the_planned_session_and_replaces_done_by_hand(client, user, garmin):
    planned_ride(user, clock.local(START).date())
    assert client.post("/api/workouts/ride-1/done", json={"minutes": 38}).status_code == 200
    client.put("/api/integrations/garmin", json={"apiKey": "k" * 40})
    items = [i for w in client.get("/api/activities/weeks").json() for i in w["items"]]
    assert [(i["title"], i["source"], i["matched"]) for i in items] == [("Evening ride", "Garmin Edge 840", True)]
    wo = client.get("/api/workouts/ride-1").json()
    assert wo["status"] == "done" and wo["actual"]["stats"][0] == {"label": "Distance", "value": "32.0 km"}
    assert client.delete("/api/workouts/ride-1/done").status_code == 409  # a recording stays


def test_fit_upload_imports_once_and_matches_the_plan(client, user, garmin, tmp_path):
    planned_ride(user, clock.local(START).date())
    r = client.post("/api/activities/upload", content=ride_zip(), headers={"content-type": "application/octet-stream"})
    assert r.status_code == 200, r.text
    assert r.json()["matched"] == "Easy ride" and r.json()["minutes"] == 40
    assert client.get("/api/workouts/ride-1").json()["status"] == "done"
    assert len(list((tmp_path / str(user) / "uploads").glob("*.fit"))) == 1
    again = client.post("/api/activities/upload", content=ride_zip(), headers={"content-type": "application/octet-stream"})
    assert again.status_code == 409 and "already uploaded" in again.json()["detail"]
    # the same recording zipped again (other name and file time, so other bytes), and as the bare .fit file
    rezipped = ride_zip(name="ride.fit", stamp=(2026, 12, 5, 8, 30, 0))
    assert rezipped != ride_zip()
    with zipfile.ZipFile(io.BytesIO(rezipped)) as z:
        bare = z.read("ride.fit")
    for same in (rezipped, bare):
        r = client.post("/api/activities/upload", content=same, headers={"content-type": "application/octet-stream"})
        assert r.status_code == 409 and "already uploaded" in r.json()["detail"]
    saved = list((tmp_path / str(user) / "uploads").glob("*.fit"))
    assert len(saved) == 1 and saved[0].read_bytes() == bare  # the recording itself is kept, not the ZIP
    # a ride with other numbers at the same start time is still the same workout
    other = client.post("/api/activities/upload", content=ride_zip(watts=210), headers={"content-type": "application/octet-stream"})
    assert other.status_code == 409 and "already uploaded" in other.json()["detail"]
    bad = client.post("/api/activities/upload", content=b"not a fit file at all", headers={"content-type": "application/octet-stream"})
    assert bad.status_code == 409 and "not a readable FIT file" in bad.json()["detail"]
    client.post("/api/auth/logout")
    assert client.post("/api/activities/upload", content=b"x").status_code == 401


def test_clean_key_drops_paste_noise():
    assert garmin_api.clean_key("  abc.def\n") == "abc.def"
    assert garmin_api.clean_key('"abc def"') == "abcdef"
    assert garmin_api.clean_key("ApiKey abc123") == "abc123"
    assert garmin_api.clean_key("apikeyabc") == "apikeyabc"


def _opener_failing_with(code, body, headers=None):
    import urllib.error

    def opener(req, timeout):
        if headers is not None:
            headers.update(dict(req.header_items()))
        raise urllib.error.HTTPError(req.full_url, code, "no", {}, io.BytesIO(body))
    return opener


def test_client_names_itself_and_reports_garmins_answer():
    seen = {}
    c = garmin_api.GarminClient("k", opener=_opener_failing_with(401, b'{"message":"Invalid API key"}', seen),
                                pause_s=0)
    with pytest.raises(garmin_api.GarminAuthError) as err:
        c.token()
    assert seen["User-agent"].startswith("sport-app/")
    assert "401" in str(err.value) and "Invalid API key" in str(err.value)


def test_html_403_is_a_block_not_a_bad_key():
    c = garmin_api.GarminClient("k", opener=_opener_failing_with(403, b"<!DOCTYPE html><html>blocked</html>"),
                                pause_s=0)
    with pytest.raises(garmin_api.GarminError) as err:
        c.token()
    assert not isinstance(err.value, garmin_api.GarminAuthError)
    assert "firewall" in str(err.value)


def test_worker_check_prints_each_call(client, user, garmin, capsys):
    from app.jobs import worker
    assert client.put("/api/integrations/garmin", json={"apiKey": "ApiKey  my-personal-key"}).status_code == 200
    worker.check()
    out = capsys.readouterr().out
    assert "token exchange: ok" in out and "activities, last 7 days: 1 found" in out
    assert "my-personal-key" not in out


def test_worker_waits_until_the_database_is_at_this_versions_migration(client, monkeypatch):
    from app.jobs import worker
    naps = []
    monkeypatch.setattr(worker.time, "sleep", naps.append)
    assert worker._head() is not None
    worker.wait_for_schema(tries=3, pause=0)
    assert naps == []  # the test database is migrated: no waiting
    monkeypatch.setattr(worker, "_head", lambda: "a-newer-migration")
    worker.wait_for_schema(tries=3, pause=0)
    assert naps == [0, 0, 0]  # the api has not migrated yet: wait, then carry on
    monkeypatch.setattr(worker, "_head", lambda: None)  # no migration files next to the code: tables are enough
    worker.wait_for_schema(tries=3, pause=0)
    assert naps == [0, 0, 0]
