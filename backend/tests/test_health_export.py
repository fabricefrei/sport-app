"""Workouts for Health Connect: what is given out, the estimate of the active calories, nothing twice."""
import datetime as dt

import pytest

from app.models import Activity, Metric, PlannedSession, SessionResult, SetLog, User
from app.services import clock, garmin_sync, health_export
from tests.test_garmin import START, FakeGarmin, garmin, item, user  # noqa: F401

URL = "/api/integrations/health/export"
T0 = START.replace(microsecond=0)


def weigh(user_id, kg=80.0):
    add(Metric(user_id=user_id, metric="body_weight", value=kg, measured_on=clock.today(), source="manual"))


def add(*rows):
    from app.db import SessionLocal
    with SessionLocal() as db:
        db.add_all(rows)
        db.commit()
        return [r.id for r in rows]


def done(user_id, kind="strength", sport="", start=T0, minutes=60, title="Full body", feel=None, last_set=None,
         source="manual", km=None, saved=None, **metrics):
    """`saved` is when it was logged or ticked off, two days ago unless said."""
    [sid] = add(PlannedSession(user_id=user_id, slug=f"s-{kind}-{start.timestamp()}-{title}", date=clock.local(start).date(),
                               kind=kind, sport=sport, title=title, minutes=minutes, status="done", content={}))
    if kind == "strength":
        add(SessionResult(user_id=user_id, session_id=sid, started_at=start, feel=feel))
    if last_set is not None:
        add(SetLog(user_id=user_id, session_id=sid, exercise_name="Squat", set_number=1, weight=60, reps=8, done_at=last_set))
    [aid] = add(Activity(user_id=user_id, kind=kind, title=title, start=start, minutes=minutes, distance_km=km,
                         metrics={"duration_s": minutes * 60, **metrics}, source=source, matched_session_id=sid,
                         created_at=saved or clock.now() - dt.timedelta(days=2)))
    return aid, sid


def items(client):
    r = client.get(URL)
    assert r.status_code == 200, r.text
    return r.json()["items"]


def workouts(client):
    return client.get(URL).json()["workouts"]


def given_out(client):
    """The names of the workouts in `items`, which carry none themselves."""
    names = {w["name"]: w["title"] for w in workouts(client)}
    return [names[x["id"]] for x in items(client)]


def choose(client, activity_id, share, rule=None):
    r = client.put(f"{URL}/{activity_id}", json={"share": share, "rule": rule})
    assert r.status_code == 200, r.text
    return r.json()


def always(client, kind="strength", rule="always"):
    r = client.put(f"{URL}/rules", json={"kind": kind, "rule": rule})
    assert r.status_code == 200, r.text
    return {x["kind"]: x["rule"] for x in r.json()["rules"]}


def share_all(client):
    for w in workouts(client):
        choose(client, w["id"], True)


def at(text):
    return dt.datetime.fromisoformat(text)


@pytest.mark.parametrize("args, kcal", [
    (("strength", "", 1.0, 80), 200),                     # (3.5 - 1) x 80 kg x 1 h
    (("strength", "", 1.0, 80, None, "hard"), 320),
    (("mobility", "", 0.5, 80), 52),
    (("endurance", "ride", 1.0, 80), 480),
    (("endurance", "run", 1.0, 80, 10.0), 800),           # 1 kcal per kg and km
    (("endurance", "run", 1.0, 80, 100.0), 1120),         # a mistyped distance is held back
    (("endurance", "walk", 1.0, 80, 5.0), 200),
    (("other", "", 1.0, 80), 240),
])
def test_the_estimate(args, kcal):
    assert health_export.active_kcal(*args) == kcal


def test_a_gym_session_is_given_out(client, user):  # noqa: F811
    weigh(user)
    aid, _ = done(user)
    share_all(client)
    [x] = items(client)
    assert (x["id"], x["type"], x["title"], x["kcal"], x["byHand"]) == (f"sport-{aid}", 45, "", 200, False)
    assert at(x["start"]) == T0 and at(x["end"]) == T0 + dt.timedelta(hours=1)


@pytest.mark.parametrize("kind, sport, title", [
    ("strength", "", ""),                 # "Strength training" is what Health Connect says
    ("endurance", "run", ""),
    ("other", "floorball", "Floorball"),  # there only "Other workout"
    ("other", "own-hula-hoop", "Hula hoop"),
    ("other", "", ""),
])
def test_health_connect_reads_the_sport_not_the_workouts_name(client, user, kind, sport, title):  # noqa: F811
    weigh(user)
    done(user, kind, sport, title="Home: knee and shoulder")
    share_all(client)
    assert [x["title"] for x in items(client)] == [title]
    assert given_out(client) == ["Home: knee and shoulder"]


def test_nothing_without_a_body_weight(client, user):  # noqa: F811
    aid, _ = done(user)
    choose(client, aid, True, "always")  # the question can be answered, the estimate comes with the weight
    assert client.get(URL).json()["needsWeight"] is True and items(client) == []
    [w] = workouts(client)
    assert w["kcal"] is None and w["rule"] == "always" and w["note"] == "Not written, your body weight is missing"
    weigh(user)
    assert len(items(client)) == 1


def test_a_forgotten_clock_ends_after_the_last_set(client, user):  # noqa: F811
    weigh(user)
    done(user, minutes=300, last_set=T0 + dt.timedelta(minutes=50))
    share_all(client)
    [x] = items(client)
    assert at(x["end"]) == T0 + dt.timedelta(hours=1) and x["kcal"] == 200


def recorded_at(x):
    return x["recording"] and (at(x["recording"]["start"]), at(x["recording"]["end"]))


def test_a_recording_alone_does_not_take_it_back(client, user):  # noqa: F811
    """The owner, 2026-12-28: only when the calories are in Health Connect from another app, which the phone sees. The
    server tells it when the device recorded the workout."""
    weigh(user)
    done(user)
    share_all(client)
    assert items(client)[0]["recording"] is None
    watch = T0 + dt.timedelta(minutes=5)
    add(Activity(user_id=user, kind="strength", title="Strength", start=watch, minutes=50, metrics={},
                 source="garmin", external_id="1"))
    [x] = items(client)
    assert recorded_at(x) == (watch, watch + dt.timedelta(minutes=50))
    assert (at(x["start"]), x["kcal"]) == (T0, 200) and workouts(client)[0]["state"] == "on"
    done(user, "endurance", "run", start=T0 - dt.timedelta(days=2), source="garmin")
    assert len(items(client)) == 1  # what was never logged in the app is not given out


def test_one_recording_stands_for_one_workout(client, user):  # noqa: F811
    """Two gym sessions on a day, the watch recorded the second: its calories are not those of the first."""
    weigh(user)
    done(user, start=T0 - dt.timedelta(hours=5), title="Morning")
    done(user, title="Evening")
    add(Activity(user_id=user, kind="strength", title="Strength", start=T0, minutes=60, metrics={}, source="garmin", external_id="1"))
    share_all(client)
    morning, evening = items(client)
    assert morning["recording"] is None and recorded_at(evening)[0] == T0


def test_entries_by_hand_do_not_lie_on_each_other(client, user):  # noqa: F811
    weigh(user)
    done(user, "endurance", "run", minutes=40, by_hand=True, title="Run")
    done(user, "mobility", minutes=20, by_hand=True, title="Stretch")
    assert items(client) == []
    share_all(client)
    run, stretch = items(client)
    assert (run["type"], stretch["type"]) == (33, 46) and run["byHand"] and stretch["byHand"]
    assert at(stretch["start"]) == at(run["end"])


def test_only_the_last_four_weeks_and_the_own_workouts(client, user, make_user):  # noqa: F811
    weigh(user)
    old, _ = done(user, start=T0 - dt.timedelta(days=40))
    choose(client, old, True)
    assert items(client) == []
    aid, _ = done(user)
    choose(client, aid, True)
    make_user("sam", "secret-pw", "Sam")
    client.post("/api/auth/login", json={"username": "sam", "password": "secret-pw"})
    assert client.get(URL).json()["items"] == []


def import_run(user_id):
    """The watch's recording comes in: a run of 40 minutes at START."""
    from app.db import SessionLocal
    with SessionLocal() as db:
        garmin_sync.import_activity(db, db.get(User, user_id), FakeGarmin(), item(), hr_zones=None, ftp=None)
        db.commit()


def test_the_recording_takes_the_place_of_one_ticked_off(client, user, garmin):  # noqa: F811
    """The owner's case: intervals recorded by the watch, ticked off in the app before the import. The entry in Health
    Connect keeps its name, so it is the same one, with the true time."""
    weigh(user)
    aid, _ = done(user, "endurance", "run", start=T0 + dt.timedelta(hours=3), minutes=40, by_hand=True, title="Intervals")
    choose(client, aid, True)
    [before] = items(client)
    import_run(user)
    [x] = items(client)
    assert x["id"] == before["id"] == f"sport-{aid}" and x["type"] == 33 and x["byHand"] is False
    assert recorded_at(x) == (at(x["start"]), at(x["end"])) and at(x["start"]) == T0
    [w] = workouts(client)
    assert (w["name"], w["state"]) == (x["id"], "on") and w["id"] != aid
    choose(client, w["id"], False)  # the switch still works
    assert items(client) == []


def test_a_recording_of_one_not_shared_stays_out(client, user, garmin):  # noqa: F811
    weigh(user)
    done(user, "endurance", "run", start=T0 + dt.timedelta(hours=3), minutes=40, by_hand=True, title="Intervals")
    import_run(user)
    assert items(client) == [] and workouts(client) == []


def test_it_still_stands_for_it_after_a_correction(client, user, garmin):  # noqa: F811
    weigh(user)
    aid, _ = done(user, "endurance", "run", start=T0 + dt.timedelta(hours=3), minutes=40, by_hand=True)
    choose(client, aid, True)
    import_run(user)
    rec = workouts(client)[0]["id"]
    assert client.put(f"/api/activities/{rec}", json={"minutes": 20}).status_code == 200
    assert [x["id"] for x in items(client)] == [f"sport-{aid}"]
    assert client.delete(f"/api/activities/{rec}").status_code == 204  # deleted by the user: then it goes
    assert items(client) == []


def test_ticked_off_after_the_import_on_another_session(client, user, garmin):  # noqa: F811
    """The recording matched nothing, the session is ticked off later with a made-up time on the same day: it goes to the
    time of the recording, where the phone looks for other calories."""
    weigh(user)
    import_run(user)
    aid, _ = done(user, "endurance", "", start=T0 + dt.timedelta(hours=3), minutes=30, by_hand=True)
    choose(client, aid, True)
    [x] = items(client)
    assert recorded_at(x) == (at(x["start"]), at(x["end"])) and at(x["start"]) == T0


def test_a_finished_session_goes_out_at_once(client, user, monkeypatch):  # noqa: F811
    """Also with Garmin connected and no import since (the owner, 2026-12-27: write at once, take it back later)."""
    from app.services import integrations
    monkeypatch.setattr(integrations, "garmin_connected", lambda u: True)
    weigh(user)
    always(client)
    done(user, start=clock.now() - dt.timedelta(minutes=61), saved=clock.now() + dt.timedelta(seconds=1))
    assert len(items(client)) == 1 and workouts(client)[0]["state"] == "on"


def test_one_ticked_off_by_hand_goes_out_at_once(client, user):  # noqa: F811
    weigh(user)
    aid, _ = done(user, "endurance", "run", by_hand=True, saved=clock.now())
    choose(client, aid, True)
    assert len(items(client)) == 1


def test_the_list_says_why_one_is_not_shared(client, user):  # noqa: F811
    weigh(user)
    aid, _ = done(user)
    assert [(w["state"], w["note"]) for w in workouts(client)] == [("off", "Not shared, you were not asked yet")]
    always(client)
    assert workouts(client)[0]["note"] == "Not shared, done before you chose Always"
    choose(client, aid, False)
    assert workouts(client)[0]["note"] == "Not shared"


def test_a_very_short_one_is_listed_with_the_reason(client, user):  # noqa: F811
    """Two minutes to try it out: too few calories, but the app says so."""
    weigh(user)
    aid, _ = done(user, minutes=2)
    choose(client, aid, True)
    assert items(client) == []
    assert [(w["state"], w["note"]) for w in workouts(client)] == [("small", "Not shared, under 10 kcal")]


def test_a_recording_deleted_here_still_counts_as_recorded(client, user, garmin):  # noqa: F811
    weigh(user)
    import_run(user)
    from app.db import SessionLocal
    with SessionLocal() as db:
        rec = db.query(Activity).filter_by(user_id=user).one().id
    assert client.delete(f"/api/activities/{rec}").status_code == 204
    aid, _ = done(user, minutes=40)
    choose(client, aid, True, "always")
    assert recorded_at(items(client)[0])[0] == T0


def test_the_choice_survives_and_is_the_owners_only(client, user, make_user):  # noqa: F811
    weigh(user)
    aid, _ = done(user)
    choose(client, aid, False)
    assert items(client) == []
    make_user("sam", "secret-pw", "Sam")
    client.post("/api/auth/login", json={"username": "sam", "password": "secret-pw"})
    assert client.put(f"{URL}/{aid}", json={"share": True}).status_code == 404


def test_a_made_up_time_on_another_sports_recording_is_no_double(client, user):  # noqa: F811
    weigh(user)
    aid, _ = done(user, "mobility", minutes=30, by_hand=True, title="Stretch")
    done(user, "endurance", "ride", source="garmin", sport_recorded="cycling")
    choose(client, aid, True)
    assert given_out(client) == ["Stretch"]


def test_nothing_goes_out_before_the_user_was_asked(client, user):  # noqa: F811
    weigh(user)
    done(user)
    [w] = workouts(client)
    assert items(client) == [] and (w["state"], w["rule"], w["kind"]) == ("off", None, "Gym sessions")
    assert client.get(URL).json()["rules"] == [{"kind": "strength", "label": "Gym sessions", "rule": None}]


def test_always_holds_for_this_kind_from_this_workout_on(client, user):  # noqa: F811
    weigh(user)
    old, _ = done(user, start=T0 - dt.timedelta(days=3), title="Before")
    first, _ = done(user, title="First")
    choose(client, first, True, "always")
    now = clock.now()
    later, _ = done(user, start=T0 + dt.timedelta(hours=2), title="Later", saved=now + dt.timedelta(seconds=1))
    run, _ = done(user, "endurance", "run", title="Run", saved=now + dt.timedelta(seconds=1))
    assert given_out(client) == ["First", "Later"]
    choose(client, later, False)  # the switch of one workout
    assert given_out(client) == ["First"]
    assert {w["title"]: w["rule"] for w in workouts(client)} == {"Before": "always", "First": "always", "Later": "always", "Run": None}


def test_by_hand_keeps_what_went_out_and_leaves_the_rest_to_the_user(client, user):  # noqa: F811
    weigh(user)
    assert always(client) == {"strength": "always"}
    done(user, title="Went out", saved=clock.now() + dt.timedelta(seconds=1))
    assert given_out(client) == ["Went out"]
    assert always(client, rule="manual") == {"strength": "manual"}
    done(user, start=T0 + dt.timedelta(hours=2), title="Next", saved=clock.now() + dt.timedelta(seconds=1))
    assert given_out(client) == ["Went out"]
    assert client.put(f"{URL}/rules", json={"kind": "chess", "rule": "always"}).status_code == 404


def test_always_holds_when_the_recording_comes(client, user, garmin):  # noqa: F811
    """Ticked off first, imported later, with the rule on: it stays given out, and the rule may change after that."""
    weigh(user)
    always(client, "run")
    aid, _ = done(user, "endurance", "run", start=T0 + dt.timedelta(hours=3), minutes=40, by_hand=True, saved=clock.now() + dt.timedelta(seconds=1))
    import_run(user)
    always(client, "run", "manual")
    assert [x["id"] for x in items(client)] == [f"sport-{aid}"]
