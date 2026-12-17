"""Plan against done for recorded endurance workouts: curve, laps, intervals, sport swaps, coach and screen."""
import datetime as dt

from app.integrations.fit import FitFile
from app.integrations.workout_metrics import summarize
from app.services import clock, endurance, garmin_sync
from sqlalchemy import select
from tests.test_garmin import START, FakeGarmin, garmin, item, user  # noqa: F401 - fixtures

T0 = dt.datetime(2026, 5, 1, 17, 0, tzinfo=dt.UTC)
FLOORS = [100, 125, 142, 155, 165]
PLAN_4X4 = ([{"label": "Warm-up", "minutes": 12, "zone": 2}]
            + [s for _ in range(4) for s in ({"label": "Interval", "minutes": 4, "zone": 4},
                                             {"label": "Recovery", "minutes": 3, "zone": 1})]
            + [{"label": "Cool-down", "minutes": 8, "zone": 1}])


def interval_ride(watts=(262, 268, 259, 247), warmup_s=14 * 60, laps=True, power=True):
    """A ride done freely: longer warm-up than planned, four hard blocks, lap button at each change."""
    recs, marks, t, hr = [], [], 0, 110.0
    parts = [(warmup_s, 150, 128, False)]
    for w in watts:
        parts += [(240, w, 172, True), (180, 110, 125, False)]
    for dur, w, target, hard in parts:
        marks.append({"start_time": T0 + dt.timedelta(seconds=t), "total_timer_time": dur, "lap_trigger": 0})
        for _ in range(dur):
            hr += (target - hr) / (35 if hard else 25)
            rec = {"timestamp": T0 + dt.timedelta(seconds=t), "heart_rate": round(hr), "speed": 9.5 if hard else 7.5}
            if power:
                rec["power"] = w
            recs.append(rec)
            t += 1
    return summarize(FitFile(records=recs, laps=marks if laps else []), hr_zones=FLOORS, ftp=255)


def test_curve_and_laps_are_kept_small():
    m = interval_ride()
    curve = m["curve"]
    assert curve["step_s"] == 10 and len(curve["hr"]) == len(curve["power"]) == (14 * 60 + 4 * 420) // 10
    assert m["laps"][1] == {"at_s": 840, "duration_s": 240, "manual": True}
    assert m["hr_zone_floors"] == FLOORS


def test_intervals_come_from_the_laps_and_are_graded_on_power():
    out = endurance.analyse(interval_ride(), PLAN_4X4, sport="ride", ftp=255)
    assert out["source"] == "laps" and out["signal"] == "power"
    rows = out["intervals"]
    assert [r["avg_power"] for r in rows] == [262, 268, 259, 247]
    assert [r["start_min"] for r in rows] == [14.0, 21.0, 28.0, 35.0]
    assert [r["result"] for r in rows] == ["reached", "reached", "reached", "reached"]
    assert all(r["hr_drop_60s"] > 10 for r in rows)
    low = endurance.analyse(interval_ride(watts=(225, 220, 180, 180)), PLAN_4X4, sport="ride", ftp=255)
    assert [r["result"] for r in low["intervals"]] == ["close", "close", "below", "below"]


def test_without_laps_the_hard_blocks_are_found_in_the_data():
    out = endurance.analyse(interval_ride(laps=False), PLAN_4X4, sport="ride", ftp=255)
    assert out["source"] == "detected"
    assert [round(r["start_min"]) for r in out["intervals"]] == [14, 21, 28, 35]
    hr_only = endurance.analyse(interval_ride(laps=False, power=False), PLAN_4X4, sport="ride", ftp=255)
    assert hr_only["signal"] == "hr" and len([r for r in hr_only["intervals"] if "start_min" in r]) == 4
    assert all(r["result"] == "reached" for r in hr_only["intervals"])  # graded on the heart-rate zones


def test_fewer_blocks_than_planned_are_reported_missing():
    out = endurance.analyse(interval_ride(watts=(262, 268)), PLAN_4X4, sport="ride", ftp=255)
    assert [r["result"] for r in out["intervals"]] == ["reached", "reached", "missing", "missing"]


def test_steady_plan_and_no_curve():
    assert endurance.analyse({}, PLAN_4X4, sport="ride", ftp=255) == {}
    out = endurance.analyse(interval_ride(), [{"label": "Easy", "minutes": 40, "zone": 2}], sport="ride", ftp=255)
    assert "intervals" not in out


def test_sport_words():
    assert [garmin_sync.sport_for(k) for k in ("running", "trail_running", "road_biking", "indoor_cycling",
                                               "lap_swimming", "strength_training")] == \
        ["run", "run", "ride", "ride", "swim", ""]


def _plan(user_id, day, *sessions):
    from app.db import SessionLocal
    from app.models import PlannedSession
    with SessionLocal() as db:
        for slug, sport, title, steps in sessions:
            db.add(PlannedSession(user_id=user_id, slug=slug, date=day, kind="endurance", sport=sport, title=title,
                                  minutes=sum(s["minutes"] for s in steps), status="planned", summary="",
                                  content={"steps": steps}))
        db.commit()


def test_a_run_goes_to_the_planned_run_before_the_ride(client, user, garmin):  # noqa: F811
    day = clock.local(START).date()
    _plan(user, day, ("ride-1", "ride", "Interval ride", PLAN_4X4),
          ("run-1", "run", "Easy run", [{"label": "Run", "minutes": 40, "zone": 2}]))
    garmin.items = [item(type_key="running")]
    client.put("/api/integrations/garmin", json={"apiKey": "k" * 40})
    assert client.get("/api/workouts/run-1").json()["status"] == "done"
    assert client.get("/api/workouts/ride-1").json()["status"] == "planned"


def test_a_run_instead_of_the_ride_shows_as_a_run(client, user, garmin):  # noqa: F811
    _plan(user, clock.local(START).date(), ("ride-1", "ride", "Interval ride", PLAN_4X4))
    garmin.items = [item(type_key="running")]
    client.put("/api/integrations/garmin", json={"apiKey": "k" * 40})
    wo = client.get("/api/workouts/ride-1").json()
    assert wo["status"] == "done" and wo["sport"] == "Run" and wo["plannedSport"] == "Ride"
    assert wo["actual"]["hr"] and wo["actual"]["stepS"] == 10
    labels = [s["label"] for s in wo["actual"]["stats"]]
    assert "Avg pace" in labels and "Max heart rate" in labels
    assert wo["actual"]["zones"] and wo["actual"]["zonesBy"] == "heart rate"


def test_the_coach_sees_plan_against_done_but_never_the_curve(client, user, garmin):  # noqa: F811
    from app.db import SessionLocal
    from app.models import User
    from app.services import coach
    _plan(user, clock.local(START).date(), ("ride-1", "ride", "Interval ride", PLAN_4X4))
    client.put("/api/integrations/garmin", json={"apiKey": "k" * 40})
    with SessionLocal() as db:
        u = db.get(User, user)
        rows = coach.recent_activities(db, u, 14)
        ctx, _ = coach.build_context(coach.raw_context(db, u))
    assert rows[0]["planned"] == {"title": "Interval ride", "sport": "ride", "minutes": 48}
    assert "curve" not in rows[0] and "laps" not in rows[0]
    sent = ctx["recent_activities"][0]
    assert sent["planned"]["title"] == "Interval ride" and "curve" not in sent
    assert "curve" not in str(ctx) and "hr_zone_floors" not in str(ctx)


def test_older_recordings_get_their_curve_from_the_saved_file(client, user, garmin):  # noqa: F811
    from app.db import SessionLocal
    from app.models import Activity, User
    client.put("/api/integrations/garmin", json={"apiKey": "k" * 40})
    with SessionLocal() as db:
        act = db.scalar(select(Activity).where(Activity.user_id == user))
        act.metrics = {k: v for k, v in act.metrics.items() if k not in ("curve", "laps")}  # as imported before
        db.commit()
        assert garmin_sync.recompute_recordings(db, db.get(User, user)) == 1
        db.refresh(act)
        assert act.metrics["curve"]["hr"] and act.metrics["curve_checked"]
        assert garmin_sync.recompute_recordings(db, db.get(User, user)) == 0  # tried once only


def test_a_recorded_workout_gets_one_coach_note(client, user, garmin, monkeypatch):  # noqa: F811
    from app.db import SessionLocal
    from app.models import AiCall, User
    from app.services import coach_ai
    from tests.ai.conftest import FakeProvider
    _plan(user, clock.local(START).date(), ("ride-1", "ride", "Interval ride", PLAN_4X4))
    client.put("/api/integrations/garmin", json={"apiKey": "k" * 40})
    fake = FakeProvider(["Steady all the way, no hard blocks. Next time hold the 4 minutes harder."])
    monkeypatch.setattr(coach_ai, "make_provider", lambda db, u, timeout: fake)
    with SessionLocal() as db:
        u = db.get(User, user)
        assert coach_ai.workout_notes(db, u) == 1
        assert coach_ai.workout_notes(db, u) == 0  # one note per workout
        sent = db.scalar(select(AiCall).where(AiCall.user_id == user, AiCall.purpose == "workout_note")).sent_summary
    assert '"planned"' in sent and '"curve"' not in sent
    assert client.get("/api/workouts/ride-1").json()["actual"]["coach"].startswith("Steady")
