"""Writes: session logging, gyms, profile, own-activity proposals. Plus user isolation."""
import pytest

from tests.test_read_endpoints import demo  # noqa: F401  (fixture)


def login_other(c):
    c.post("/api/auth/logout")
    assert c.post("/api/auth/login", json={"username": "other", "password": "other-pw"}).status_code == 200


def set_body(ex="squat", n=1, w=82.5, reps=6):
    return {"exercise": ex, "set": n, "weight": w, "reps": reps}


def test_log_set_is_an_upsert_and_visible_in_the_log(demo):
    r = demo.post("/api/sessions/gym-full/sets", json=set_body())
    assert r.status_code == 200 and r.json()["sets"] == [{"exercise": "squat", "set": 1, "weight": 82.5, "reps": 6, "done": "squat"}]
    r = demo.post("/api/sessions/gym-full/sets", json=set_body(w=85, reps=5))
    assert r.json()["sets"] == [{"exercise": "squat", "set": 1, "weight": 85, "reps": 5, "done": "squat"}]
    assert demo.get("/api/sessions/gym-full/log").json() == r.json()
    r = demo.delete("/api/sessions/gym-full/sets/squat/1")
    assert r.status_code == 200 and r.json()["sets"] == []


@pytest.mark.parametrize("body", [set_body(ex="nope"), set_body(n=0), set_body(w=-1), set_body(reps=-1)])
def test_log_set_rejects_bad_input(demo, body):
    assert demo.post("/api/sessions/gym-full/sets", json=body).status_code in (404, 422)


def test_swap_logs_what_was_actually_done_and_can_mark_equipment_missing(demo):
    gym_before = next(g for g in demo.get("/api/gyms").json() if g["active"])
    r = demo.post("/api/sessions/gym-full/swap", json={"exercise": "squat", "name": "Sandbag squat", "missing": True})
    assert r.status_code == 200 and r.json()["swaps"] == {"squat": "Sandbag squat"}
    demo.post("/api/sessions/gym-full/sets", json=set_body(w=30, reps=10))
    from app.db import SessionLocal
    from app.models import SetLog
    from sqlalchemy import select
    with SessionLocal() as db:
        log = db.scalar(select(SetLog).where(SetLog.exercise_name == "Sandbag squat"))
        assert log.planned_exercise_slug == "squat" and log.exercise_slug is None
    gym_after = next(g for g in demo.get("/api/gyms").json() if g["id"] == gym_before["id"])
    assert "Squat rack" in gym_after["missing"] and "Squat rack" not in gym_before["missing"]
    # the planned session itself is unchanged
    assert demo.get("/api/sessions/gym-full").json()["exercises"][0]["id"] == "squat"


def test_swap_to_a_library_exercise_keeps_its_slug(demo):
    demo.post("/api/sessions/gym-full/swap", json={"exercise": "rdl", "name": "Back squat (barbell)"})
    demo.post("/api/sessions/gym-full/sets", json=set_body("rdl", 1, 60, 8))
    from app.db import SessionLocal
    from app.models import SetLog
    from sqlalchemy import select
    with SessionLocal() as db:
        log = db.scalar(select(SetLog).where(SetLog.planned_exercise_slug == "rdl", SetLog.exercise_name.is_not(None)))
        assert log.exercise_slug == "squat"


def test_another_gym_for_one_session(demo):
    """Choosing the gym when a session starts is about that session: the active gym and the plan stay as they are."""
    gyms = demo.get("/api/gyms").json()
    home, active = next(g for g in gyms if not g["active"]), next(g for g in gyms if g["active"])
    r = demo.put("/api/sessions/gym-full/gym", json={"gym": home["id"]})
    assert r.status_code == 200 and r.json()["gym"] == home["name"]
    assert next(g for g in demo.get("/api/gyms").json() if g["active"])["id"] == active["id"]
    assert demo.get("/api/plan/week").json()["stale"] is False
    # "not here" in a swap is now about that gym
    demo.post("/api/sessions/gym-full/swap", json={"exercise": "row", "name": "Band row", "missing": True})
    item = next(x for x in demo.get("/api/sessions/gym-full").json()["exercises"] if x["id"] == "row")["equipment"]
    after = {g["id"]: g["missing"] for g in demo.get("/api/gyms").json()}
    assert item in after[home["id"]] and item not in after[active["id"]]
    assert demo.put("/api/sessions/gym-full/gym", json={"gym": "999999"}).status_code == 404
    assert demo.put("/api/sessions/gym-full/gym", json={"gym": "x"}).status_code == 404


def test_a_swap_says_how_the_new_exercise_is_logged(demo):
    """The session screen asks for kg, reps or seconds by what is done, not by what was planned."""
    from app.db import SessionLocal
    from app.models import Exercise
    with SessionLocal() as db:
        db.add(Exercise(slug="air-squat", name="Air squat", kind="strength", equipment="Bodyweight", logging="reps",
                        primary_muscles=["quadriceps"], secondary_muscles=[], muscles=["Quadriceps"]))
        db.add(Exercise(slug="wall-sit", name="Wall sit", kind="strength", equipment="Bodyweight", logging="seconds",
                        sides="each", defaults={"sets": 3, "seconds": 30, "rest": 50},
                        primary_muscles=["quadriceps"], secondary_muscles=[], muscles=["Quadriceps"]))
        db.commit()
    for planned, name in (("squat", "Air squat"), ("rdl", "Wall sit"), ("row", "Something at the park")):
        r = demo.post("/api/sessions/gym-full/swap", json={"exercise": planned, "name": name})
    got = r.json()["swapped"]
    assert (got["squat"]["id"], got["squat"]["load"], got["squat"]["seconds"]) == ("air-squat", "none", None)
    assert got["rdl"]["load"] == "none" and got["rdl"]["seconds"] >= 5
    assert (got["rdl"]["sides"], got["rdl"]["rest"]) == ("each", 50)  # for the timer of a hold
    assert (got["row"]["id"], got["row"]["load"]) == (None, "free")

    demo.post("/api/sessions/gym-full/sets", json=set_body("squat", 1, 0, 12))
    demo.post("/api/sessions/gym-full/sets", json=set_body("rdl", 1, 0, 40))
    log = demo.get("/api/sessions/gym-full/log").json()
    assert [(x["exercise"], x["done"]) for x in log["sets"]] == [("squat", "air-squat"), ("rdl", "wall-sit")]
    done = demo.post("/api/sessions/gym-full/finish", json={"durationSeconds": 600}).json()
    assert {h["title"] for h in done["highlights"]} == {"Air squat × 12", "Wall sit 40 s"}


def test_a_planned_hold_says_its_sides_and_rest_for_the_timer(demo):
    from app.db import SessionLocal
    from app.models import Exercise
    with SessionLocal() as db:
        db.add(Exercise(slug="wall-sit", name="Wall sit", kind="strength", equipment="Bodyweight", logging="seconds",
                        sides="both", defaults={"sets": 3, "seconds": 30, "rest": 50},
                        primary_muscles=["quadriceps"], secondary_muscles=[], muscles=["Quadriceps"]))
        db.commit()
    r = demo.put("/api/sessions/gym-full/plan", json={"exercises": [{"id": "wall-sit", "sets": 2, "seconds": 40}]})
    x = r.json()["exercises"][0]
    assert (x["hold"], x["seconds"], x["sides"], x["rest"]) == ("2 × 40 s", 40, "both", 50)


def test_finish_creates_result_from_logged_sets(demo):
    demo.post("/api/sessions/gym-full/sets", json=set_body(n=1, w=100, reps=5))
    demo.post("/api/sessions/gym-full/sets", json=set_body(n=2, w=100, reps=5))
    demo.post("/api/sessions/gym-full/sets", json=set_body("row", 1, 60, 10))
    r = demo.post("/api/sessions/gym-full/finish", json={"durationSeconds": 3000, "feel": "hard"})
    assert r.status_code == 200
    body = r.json()
    assert body["duration"] == "50 min" and body["volume"] == "1.6 t"
    assert [h["title"] for h in body["highlights"]] == ["Back squat 100 kg × 5, 5", "Seated cable row 60 kg × 10"]
    assert body["highlights"][0]["up"] is True and "+" in body["highlights"][0]["detail"]
    assert demo.get("/api/sessions/gym-full/result").json() == body
    assert demo.get("/api/plan/week").json()  # still answers
    s = next(x for d in demo.get("/api/plan/week").json()["days"] for x in d["sessions"] if x["id"] == "gym-full")
    assert s["status"] == "done"
    assert s["detail"] == "done"  # the plan now opens the summary, not a new session
    assert demo.get("/api/sessions/gym-full").json()["status"] == "done"
    assert demo.put("/api/sessions/gym-full/feel", json={"feel": "just_right"}).json() == {"feel": "just_right"}
    assert demo.put("/api/sessions/gym-full/feel", json={"feel": None}).json() == {"feel": None}
    assert demo.put("/api/sessions/gym-full/feel", json={"feel": "meh"}).status_code == 422


def test_feel_needs_a_finished_session(demo):
    assert demo.put("/api/sessions/stretch-sun/feel", json={"feel": "easy"}).status_code == 404


def test_stop_discards_sets_result_and_swaps(demo):
    demo.post("/api/sessions/gym-full/swap", json={"exercise": "squat", "name": "Leg press"})
    demo.post("/api/sessions/gym-full/sets", json=set_body())
    assert demo.get("/api/sessions/gym-full/result").status_code == 200  # the test week has one
    assert demo.post("/api/sessions/gym-full/stop").status_code == 204
    assert demo.get("/api/sessions/gym-full/log").json() == {"sets": [], "swaps": {}, "swapped": {}}
    assert demo.get("/api/sessions/gym-full/result").status_code == 404
    s = next(x for d in demo.get("/api/plan/week").json()["days"] for x in d["sessions"] if x["id"] == "gym-full")
    assert s["status"] == "today"


def test_stop_refuses_to_wipe_a_finished_session(demo):
    demo.post("/api/sessions/gym-full/sets", json=set_body())
    demo.post("/api/sessions/gym-full/finish", json={})
    assert demo.post("/api/sessions/gym-full/stop").status_code == 409
    assert demo.get("/api/sessions/gym-full/result").status_code == 200


def test_other_user_cannot_write_to_a_session(demo):
    demo.post("/api/sessions/gym-full/sets", json=set_body())
    login_other(demo)
    calls = [
        ("post", "/api/sessions/gym-full/sets", set_body()),
        ("delete", "/api/sessions/gym-full/sets/squat/1", None),
        ("post", "/api/sessions/gym-full/swap", {"exercise": "squat", "name": "x"}),
        ("post", "/api/sessions/gym-full/finish", {}),
        ("put", "/api/sessions/gym-full/feel", {"feel": "easy"}),
        ("post", "/api/sessions/gym-full/stop", None),
        ("get", "/api/sessions/gym-full/log", None),
    ]
    for method, path, body in calls:
        r = getattr(demo, method)(path, **({"json": body} if body is not None else {}))
        assert r.status_code == 404, (path, r.status_code)
    login = demo.post("/api/auth/login", json={"username": "alex", "password": "secret-pw"})
    assert login.status_code == 200
    assert len(demo.get("/api/sessions/gym-full/log").json()["sets"]) == 1


def test_writes_need_login(client):
    for method, path in [("post", "/api/sessions/x/sets"), ("post", "/api/sessions/x/stop"),
                         ("put", "/api/gyms/1/active"), ("put", "/api/profile/availability"),
                         ("post", "/api/activities/proposal/confirm")]:
        assert getattr(client, method)(path).status_code == 401, path


def test_gyms_active_missing_and_readd(demo):
    gyms = demo.get("/api/gyms").json()
    home = next(g for g in gyms if not g["active"])
    r = demo.put(f"/api/gyms/{home['id']}/active")
    assert [g["active"] for g in r.json()] == [False, True]
    r = demo.post(f"/api/gyms/{home['id']}/missing", json={"item": "Rower"})
    assert "Rower" in next(g for g in r.json() if g["id"] == home["id"])["missing"]
    demo.post(f"/api/gyms/{home['id']}/missing", json={"item": "Rower"})  # idempotent
    assert next(g for g in demo.get("/api/gyms").json() if g["id"] == home["id"])["missing"].count("Rower") == 1
    r = demo.delete(f"/api/gyms/{home['id']}/missing/Barbell")
    missing = next(g for g in r.json() if g["id"] == home["id"])["missing"]
    assert "Barbell" not in missing and "Rower" in missing
    assert demo.put("/api/gyms/99999/active").status_code == 404
    assert demo.put("/api/gyms/abc/active").status_code == 404


def test_other_user_cannot_touch_a_gym(demo):
    gym = demo.get("/api/gyms").json()[0]
    login_other(demo)
    assert demo.put(f"/api/gyms/{gym['id']}/active").status_code == 404
    assert demo.post(f"/api/gyms/{gym['id']}/missing", json={"item": "x"}).status_code == 404
    assert demo.delete(f"/api/gyms/{gym['id']}/missing/Barbell").status_code == 404
    assert demo.put(f"/api/gyms/{gym['id']}", json={"name": "Mine"}).status_code == 404
    demo.post("/api/auth/login", json={"username": "alex", "password": "secret-pw"})
    assert "x" not in next(g for g in demo.get("/api/gyms").json() if g["id"] == gym["id"])["missing"]


def test_availability_keeps_slots_and_changes_only_on(demo):
    before = {d["day"]: d for d in demo.get("/api/profile/availability").json()["days"]}
    target = next(d for d in before.values() if not d["on"])["day"]
    r = demo.put("/api/profile/availability", json={"days": [{"day": target, "on": True}, {"day": "Mon", "on": False}]})
    after = {d["day"]: d for d in r.json()["days"]}
    assert after[target]["on"] is True and after["Mon"]["on"] is False
    assert after["Mon"]["slot"] == before["Mon"]["slot"] and after["Tue"] == before["Tue"]
    assert demo.get("/api/profile/availability").json() == r.json()
    assert demo.put("/api/profile/availability", json={"days": [{"day": "Xyz", "on": True}]}).status_code == 422


def test_availability_is_per_user(demo):
    login_other(demo)
    demo.put("/api/profile/availability", json={"days": [{"day": "Mon", "on": True}]})
    demo.post("/api/auth/login", json={"username": "alex", "password": "secret-pw"})
    mon = next(d for d in demo.get("/api/profile/availability").json()["days"] if d["day"] == "Mon")
    assert mon["slot"] != ""


def test_drop_focus_note_and_remove_own_activity(demo):
    prof = demo.get("/api/profile").json()
    note, own = prof["focusNotes"][0], prof["ownActivities"][0]
    r = demo.delete(f"/api/profile/focus-notes/{note['id']}")
    assert note["id"] not in [n["id"] for n in r.json()["focusNotes"]]
    assert demo.delete(f"/api/profile/focus-notes/{note['id']}").status_code == 404
    r = demo.delete(f"/api/profile/own-activities/{own['id']}")
    assert own["id"] not in [a["id"] for a in r.json()["ownActivities"]]
    login_other(demo)
    other_own = prof["ownActivities"][1]["id"]
    assert demo.delete(f"/api/profile/own-activities/{other_own}").status_code == 404
    assert demo.delete(f"/api/profile/focus-notes/{prof['focusNotes'][1]['id']}").status_code == 404


ACTIVITY = {"title": "Climbing", "repeat": "weekly", "day": "Thursday", "time": "18:30", "minutes": 120,
            "intensity": "moderate"}


def test_add_own_activity_directly(demo):
    r = demo.post("/api/profile/own-activities", json=ACTIVITY)
    added = r.json()["ownActivities"][-1]
    assert added["title"] == "Climbing" and added["when"] == "Every Thursday 18:30"
    assert added["intensity"] == "Moderate" and added["minutes"] == 120
    once = demo.post("/api/profile/own-activities", json={**ACTIVITY, "repeat": "once", "day": "Sun"}).json()
    assert once["ownActivities"][-1]["when"].startswith("Once · Sunday")
    assert demo.post("/api/profile/own-activities", json={**ACTIVITY, "minutes": 1}).status_code == 422


def test_proposal_confirm_applies_and_clears(demo):
    pending = demo.get("/api/activities/proposal").json()
    assert pending["changes"]  # the test week's volleyball proposal
    own_before = demo.get("/api/profile").json()["ownActivities"]
    r = demo.post("/api/activities/proposal", json=ACTIVITY)
    assert r.json()["changes"] == [] and "Climbing" in r.json()["intro"]
    assert demo.get("/api/profile").json()["ownActivities"] == own_before  # nothing stored before confirming
    r = demo.post("/api/activities/proposal/confirm")
    assert [a["title"] for a in r.json()["ownActivities"]][-1] == "Climbing"
    assert demo.get("/api/activities/proposal").json() == {"intro": "", "changes": []}
    assert demo.post("/api/activities/proposal/confirm").status_code == 404


def test_proposal_decline_stores_nothing(demo):
    own_before = demo.get("/api/profile").json()["ownActivities"]
    demo.post("/api/activities/proposal", json=ACTIVITY)
    assert demo.post("/api/activities/proposal/decline").json() == {"intro": "", "changes": []}
    assert demo.get("/api/profile").json()["ownActivities"] == own_before
    assert demo.post("/api/activities/proposal/decline").status_code == 404


def test_seeded_proposal_can_be_confirmed_without_duplicating(demo):
    own_before = demo.get("/api/profile").json()["ownActivities"]
    assert demo.post("/api/activities/proposal/confirm").json()["ownActivities"] == own_before


def test_other_user_has_no_proposal_to_confirm(demo):
    login_other(demo)
    assert demo.post("/api/activities/proposal/confirm").status_code == 404
    assert demo.post("/api/activities/proposal/decline").status_code == 404


def test_demo_data_does_not_claim_garmin_or_mcp_are_connected(demo):
    """The test week says "connected", but no key is on this server and there is no MCP server yet."""
    items = {i["id"]: i for i in demo.get("/api/integrations").json()}
    assert items["garmin"]["ok"] is False and items["garmin"]["status"] == "Not connected"
    assert items["mcp"]["ok"] is False
    assert demo.post("/api/integrations/garmin/sync").status_code == 409  # nothing to import from
