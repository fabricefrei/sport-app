"""Exercises a user adds for themselves: only that user sees and plans them; a used one is hidden instead of
deleted; the first account collects what the shared library lacks (requests, own exercises and swaps by name)."""
from tests.test_read_endpoints import demo  # noqa: F401  (fixture)
from tests.test_write_endpoints import login_other

BAND_ROW = {"name": "Band face pull at the door", "category": "strength", "logging": "reps", "sides": "both",
            "pattern": "pull_horizontal", "equipment": "Resistance band", "primary": ["shoulders"],
            "secondary": ["traps"], "how": ["Band at face height.", "Pull to the forehead, elbows high."]}


def test_create_edit_find_and_only_the_owner_sees_it(demo):
    r = demo.post("/api/exercises", json=BAND_ROW)
    assert r.status_code == 201, r.text
    own = r.json()
    assert own["own"] is True and own["logging"] == "reps" and own["defaults"]["sets"] == 3
    slug = next(x["id"] for x in demo.get("/api/exercises", params={"q": "band face", "limit": 600}).json() if x["own"])
    assert slug.startswith("own-")
    assert demo.get(f"/api/exercises/{slug}/media").json()["primary"] == ["shoulders"]

    r = demo.put(f"/api/exercises/{slug}", json={**BAND_ROW, "name": "Band pull to face", "category": "hold",
                                                 "logging": "weight_reps"})
    assert r.status_code == 200 and r.json()["name"] == "Band pull to face"
    assert r.json()["logging"] == "seconds" and r.json()["category"] == "hold"  # a hold is timed

    assert demo.post("/api/exercises", json={**BAND_ROW, "primary": ["wings"]}).status_code == 422

    login_other(demo)
    assert demo.get(f"/api/exercises/{slug}").status_code == 404
    assert not [x for x in demo.get("/api/exercises", params={"q": "band", "limit": 600}).json() if x["own"]]
    assert demo.put(f"/api/exercises/{slug}", json=BAND_ROW).status_code == 404
    assert demo.delete(f"/api/exercises/{slug}").status_code == 404


def test_own_exercise_in_a_session_and_the_admin_list(demo):
    slug = demo.post("/api/exercises", json=BAND_ROW).json()
    slug = next(x["id"] for x in demo.get("/api/exercises", params={"q": "band face", "limit": 600}).json() if x["own"])
    session = demo.get("/api/sessions/gym-full").json()
    body = [{"id": x["id"], "sets": x["sets"], "reps": x.get("reps"), "weight": x.get("weight")} for x in session["exercises"]]
    r = demo.put("/api/sessions/gym-full/plan", json={"exercises": [*body, {"id": slug, "sets": 3, "reps": 12}]})
    assert r.status_code == 200, r.text
    demo.post("/api/sessions/gym-full/swap", json={"exercise": "squat", "name": "Sandbag squat", "missing": False})
    demo.post("/api/sessions/gym-full/sets", json={"exercise": "squat", "set": 1, "weight": 30, "reps": 10})

    rows = demo.get("/api/exercises/requests").json()["items"]
    assert {(*r["from"], r["name"]) for r in rows} >= {("own", "Band face pull at the door"), ("swap", "Sandbag squat")}

    # in a plan: deleting hides it (old plans and logs keep working), it is no longer offered
    assert demo.delete(f"/api/exercises/{slug}").status_code == 204
    assert not [x for x in demo.get("/api/exercises", params={"q": "band face", "limit": 600}).json() if x["own"]]
    assert demo.get("/api/sessions/gym-full").json()["exercises"][-1]["name"] == "Band face pull at the door"

    login_other(demo)
    assert demo.get("/api/exercises/requests").json() == {"admin": False, "items": []}  # only the first account
    # another user cannot plan it
    other = demo.post("/api/exercises", json={**BAND_ROW, "name": "Unused one"})
    mine = next(x["id"] for x in demo.get("/api/exercises", params={"q": "unused", "limit": 600}).json() if x["own"])
    assert demo.delete(f"/api/exercises/{mine}").status_code == 204  # never used: really gone
    assert demo.get(f"/api/exercises/{mine}").status_code == 404
    assert other.status_code == 201


def test_swaps_offer_own_exercises_to_their_owner_only(demo):
    from app.db import SessionLocal
    from app.models import Exercise
    from app.services.library import load_library, swap_options

    with SessionLocal() as db:
        load_library(db)
    body = {"name": "Belt squat", "category": "strength", "logging": "weight_reps", "sides": "both", "pattern": "squat",
            "equipment": "Belt squat machine", "primary": ["quadriceps"], "secondary": [], "how": []}
    own = demo.post("/api/exercises", json=body).json()["id"]
    rows = demo.get("/api/sessions/gym-full/swaps/barbell-squat").json()
    assert rows[0]["same"] and not next(r for r in rows if r["id"] == own)["same"]
    assert demo.put(f"/api/exercises/{own}", json={**body, "family": "Squat"}).json()["family"] == "Squat"
    rows = demo.get("/api/sessions/gym-full/swaps/barbell-squat").json()
    assert next(r for r in rows if r["id"] == own)["same"]  # grouped with the squats: one of them now
    ids = [r["id"] for r in rows]
    assert own in ids and "hack-squat-machine" in ids and not {"squat", "rdl", "barbell-squat"} & set(ids)
    with SessionLocal() as db:  # without a user, and so for the names in a plan, nobody's own exercises
        assert own not in [e.slug for e in swap_options(db, db.get(Exercise, "barbell-squat"), set(), limit=100)]
    login_other(demo)
    assert demo.get("/api/sessions/gym-full/swaps/barbell-squat").status_code == 404


def test_requests_are_collected_and_exported_without_names(demo):
    from app.db import SessionLocal
    from app.models import Exercise
    from app.services.library import load_library

    with SessionLocal() as db:
        load_library(db)
        shared = db.query(Exercise).filter(Exercise.owner_id.is_(None))
        offered = shared.filter(Exercise.hidden.is_(False)).order_by(Exercise.slug).first().name
        names = {e.name.lower() for e in shared.filter(Exercise.hidden.is_(False))}
        hidden = next(e for e in shared.filter(Exercise.hidden.is_(True)).order_by(Exercise.slug) if e.name.lower() not in names)
        hidden_name, hidden_slug = hidden.name, hidden.slug

    login_other(demo)
    assert demo.post("/api/exercises/requests", json={"name": offered.upper()}).status_code == 409  # it is there
    mine = demo.post("/api/exercises/requests", json={"name": "Zercher carry", "note": "Bar in the elbows"})
    assert mine.status_code == 201 and [r["name"] for r in mine.json()["items"]] == ["Zercher carry"]
    assert demo.post("/api/exercises/requests", json={"name": "zercher-carry"}).status_code == 409  # asked already
    assert demo.post("/api/exercises/requests", json={"name": "--"}).status_code == 409
    demo.post("/api/exercises/requests", json={"name": "Taken back"})
    left = demo.post("/api/exercises/requests/remove", json={"key": "taken back"}).json()["items"]
    assert [r["name"] for r in left] == ["Zercher carry"]
    demo.post("/api/exercises/requests", json={"name": hidden_name})
    assert demo.get("/api/exercises/requests/export").status_code == 409

    demo.post("/api/auth/logout")
    assert demo.post("/api/auth/login", json={"username": "alex", "password": "secret-pw"}).status_code == 200
    # the same name as an own exercise of somebody else: one entry with both; an own one counts before it is used
    demo.post("/api/exercises", json={**BAND_ROW, "name": "Zercher Carry"})
    first = demo.get("/api/exercises/requests").json()["items"][0]
    assert first["from"] == ["own", "request"] and first["by"] == ["Alex", "Other"] and first["note"] == "Bar in the elbows"

    r = demo.get("/api/exercises/requests/export")
    entry = r.json()["exercises"][0]
    assert entry["slug"] == "zercher-carry" and entry["asked_by"] == 2 and entry["primary"] == ["shoulders"]
    assert entry["steps"] == BAND_ROW["how"] and entry["details"]["logging"] == "reps" and entry["hidden_entry"] is None
    assert next(e for e in r.json()["exercises"] if e["name"] == hidden_name)["hidden_entry"] == hidden_slug
    assert "Alex" not in r.text and "Other" not in r.text

    # off the list for everyone, the own exercise stays; asked for again it is back
    left = demo.post("/api/exercises/requests/remove", json={"key": "zercher carry"}).json()["items"]
    assert "Zercher carry" not in [x["name"] for x in left]
    assert [x for x in demo.get("/api/exercises", params={"q": "zercher carry", "limit": 600}).json() if x["own"]]
    demo.post("/api/exercises/requests", json={"name": "Zercher carry"})
    assert "zercher carry" in [x["key"] for x in demo.get("/api/exercises/requests").json()["items"]]

    # an own exercise nobody asked for is taken off too
    demo.post("/api/exercises", json={**BAND_ROW, "name": "Door row"})
    assert "door row" in [x["key"] for x in demo.get("/api/exercises/requests").json()["items"]]
    left = demo.post("/api/exercises/requests/remove", json={"key": "door row"}).json()["items"]
    assert "door row" not in [x["key"] for x in left]

    with SessionLocal() as db:  # the library offers it now: gone by itself
        db.add(Exercise(slug="zercher-carry", name="Zercher carry"))
        db.commit()
    assert "zercher carry" not in [x["key"] for x in demo.get("/api/exercises/requests").json()["items"]]


def test_a_name_typed_in_a_swap_takes_no_strangers_exercise(demo):
    """Only the library and the user's own ones are recognised, and % and _ are letters like any other."""
    from sqlalchemy import select

    from app.db import SessionLocal
    from app.models import SetLog

    def logged_as(name):
        assert demo.post("/api/sessions/gym-full/swap", json={"exercise": "squat", "name": name}).status_code == 200
        demo.post("/api/sessions/gym-full/sets", json={"exercise": "squat", "set": 1, "weight": 30, "reps": 10})
        with SessionLocal() as db:
            return db.scalar(select(SetLog.exercise_slug).where(SetLog.planned_exercise_slug == "squat")
                             .order_by(SetLog.done_at.desc(), SetLog.id.desc()))
    assert logged_as("%") is None and logged_as("_____") is None
    login_other(demo)
    demo.post("/api/exercises", json=BAND_ROW)
    demo.post("/api/auth/login", json={"username": "alex", "password": "secret-pw"})
    assert logged_as(BAND_ROW["name"]) is None
    mine = demo.post("/api/exercises", json=BAND_ROW).json()["id"]
    assert logged_as(BAND_ROW["name"].upper()) == mine
