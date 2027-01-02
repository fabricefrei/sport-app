"""Gyms edited in place (services/gyms.py `change`), and when a change of a gym or the profile makes a plan out of date:
only when it touches what is planned (the owner, 2026-12-26: a deleted gym said the plan had changed)."""
import re
from pathlib import Path

from app.ai.tools import EQUIPMENT
from tests.test_done_early import at, find, planned  # noqa: F401
from tests.test_planning import ex, fresh, monday, setup, use  # noqa: F401
from tests.test_planning import week as day_plan
from tests.test_short_week import plan


def week(c, offset=0):
    return c.get(f"/api/plan/week?offset={offset}").json()


def used(c, title="Legs"):
    return [x["equipment"] for x in c.get(f"/api/sessions/{find(c, title)['id']}").json()["exercises"] if x["equipment"]]


def add(c, name):
    return next(g for g in c.post("/api/gyms", json={"name": name}).json() if g["name"] == name)


def change(c, gym, status=200, **body):
    r = c.put(f"/api/gyms/{gym['id']}", json=body)
    assert r.status_code == status, r.text
    return next(g for g in r.json() if g["id"] == gym["id"]) if status == 200 else r.json()


def test_the_page_lists_exactly_what_the_library_needs():
    text = (Path(__file__).resolve().parents[2] / "frontend/js/utils/equipment.js").read_text()
    groups = text[text.index("EQUIPMENT_GROUPS"):text.index("];")]
    listed = re.findall(r"'([^']+)'", re.sub(r"\['[^']+', \[", "[", groups))  # without the names of the groups
    assert sorted(listed) == sorted(EQUIPMENT)


def test_name_note_and_equipment_are_edited_one_by_one(fresh):
    gym, other = add(fresh, "City Gym"), add(fresh, "Home")
    assert change(fresh, gym, name=" City ", note="Busy") | {"id": 0} == {
        "id": 0, "name": "City", "note": "Busy", "missing": [], "active": True}
    assert change(fresh, gym, missing=["Barbell", "Sled", "Barbell"])["missing"] == ["Barbell", "Sled"]
    now = change(fresh, gym, missing=["Sled", "Bench"])
    assert now["missing"] == ["Sled", "Bench"] and now["name"] == "City" and now["note"] == "Busy"
    assert change(fresh, gym, missing=[])["missing"] == []
    assert "already" in change(fresh, other, 409, name="city")["detail"]
    assert change(fresh, gym, name="CITY")["name"] == "CITY"  # its own name is free
    change(fresh, gym, 409, name="  ")


def test_a_gym_the_plan_does_not_use_changes_nothing(planned, monday, monkeypatch):
    at(monkeypatch, monday, hour=13)
    city = add(planned, "City Gym")
    assert find(planned, "Legs") and planned.get(f"/api/sessions/{find(planned, 'Legs')['id']}").json()["gym"] == "City Gym"
    home = add(planned, "Home")
    change(planned, home, missing=list(EQUIPMENT))
    change(planned, city, name="Town Gym", note="New name")
    planned.delete(f"/api/gyms/{home['id']}")
    assert week(planned)["stale"] is False and week(planned)["lacks"] == []


def test_deleting_the_gym_of_the_plan_moves_it_to_the_next_one(planned, monday, monkeypatch):
    at(monkeypatch, monday, hour=13)
    city, home = add(planned, "City Gym"), add(planned, "Home")
    planned.delete(f"/api/gyms/{city['id']}")
    assert planned.get(f"/api/sessions/{find(planned, 'Legs')['id']}").json()["gym"] == "Home"
    assert week(planned)["stale"] is False
    planned.delete(f"/api/gyms/{home['id']}")
    assert week(planned)["stale"] is False


def test_only_missing_equipment_the_plan_uses_makes_it_out_of_date(planned, monday, monkeypatch):
    at(monkeypatch, monday, hour=13)
    city, kit = add(planned, "City Gym"), used(planned)
    unused = next(e for e in EQUIPMENT if e not in kit + used(planned, "Upper body"))
    change(planned, city, missing=[unused])
    assert week(planned)["stale"] is False
    change(planned, city, missing=[unused, kit[0]])
    assert week(planned)["stale"] is True and week(planned)["lacks"] == [kit[0]] and week(planned, 1)["lacks"] == [kit[0]]
    change(planned, city, missing=[unused])  # a tick taken off by mistake and put back
    assert week(planned)["stale"] is False

    change(planned, city, missing=[kit[0]])
    planned.post("/api/plan/generate", json={"week": "this"})
    assert kit[0] not in used(planned) and week(planned)["stale"] is False and week(planned, 1)["stale"] is False
    at(monkeypatch, monday, hour=14)
    change(planned, city, missing=[])  # what was replaced for want of it can come back
    assert week(planned)["stale"] is True and week(planned)["lacks"] == [] and week(planned)["back"] == [kit[0]]
    change(planned, city, missing=[kit[0]])  # not after all
    assert week(planned)["stale"] is False
    change(planned, city, missing=[])
    planned.post("/api/plan/generate", json={"week": "this"})
    assert used(planned) == kit and week(planned)["stale"] is False


def test_a_squat_without_a_rack_is_replaced_and_comes_back(planned, monday, monkeypatch):
    """An exercise can need several things (2027-01-02): the barbell is there, the rack is not."""
    at(monkeypatch, monday, hour=13)
    city = add(planned, "City Gym")
    ids = lambda title: [x["id"] for x in planned.get(f"/api/sessions/{find(planned, title)['id']}").json()["exercises"]]  # noqa: E731
    change(planned, city, missing=["Squat rack"])
    assert week(planned)["lacks"] == ["Squat rack"]
    planned.post("/api/plan/generate", json={"week": "this"})
    assert "barbell-squat" not in ids("Legs") and "romanian-dead-lift" in ids("Legs") and "bench-press" not in ids("Upper body")
    assert len(set(ids("Legs"))) == 2 and week(planned)["stale"] is False
    change(planned, city, missing=[])
    assert week(planned)["back"] == ["Squat rack"]


def test_a_session_at_home_says_what_is_not_possible_and_names_the_kettlebell(planned, monday, monkeypatch):
    at(monkeypatch, monday, hour=13)
    add(planned, "City Gym")
    home, legs = add(planned, "Home"), find(planned, "Legs")["id"]
    change(planned, home, missing=[e for e in EQUIPMENT if e != "Kettlebell"])
    there = planned.put(f"/api/sessions/{legs}/gym", json={"gym": home["id"]}).json()
    assert {x["id"]: x.get("lacks") for x in there["exercises"]}["barbell-squat"] == "Barbell"
    planned.put(f"/api/gyms/{home['id']}/active")
    planned.post("/api/plan/generate", json={"week": "this"})
    rows = [x for t in ("Legs", "Upper body") for x in planned.get(f"/api/sessions/{find(planned, t)['id']}").json()["exercises"]]
    assert rows and {x["equipment"] for x in rows} <= {"Kettlebell", ""} and "Kettlebell" in {x["equipment"] for x in rows}
    assert not any("lacks" in x or "umbbell" in x["name"] for x in rows)


def test_a_stretch_needs_its_equipment_too(fresh, use, monday, monkeypatch):
    at(monkeypatch, monday)
    setup(fresh)
    city = add(fresh, "City Gym")
    roll = next(e for e in fresh.get("/api/exercises?limit=600").json() if e["equipment"] == "Foam roller" and e["kind"] == "mobility")
    plan(fresh, use, day_plan(monday, wed=[{"kind": "mobility", "title": "Rolling", "minutes": 10, "summary": "Loose legs.",
                                              "exercises": [ex(roll["id"], 1, hold=45)]}]))
    change(fresh, city, missing=["Foam roller"])
    assert week(fresh)["lacks"] == ["Foam roller"]


def test_with_a_program_a_new_note_leads_to_the_coach(planned, monday, monkeypatch):
    city, kit = add(planned, "City Gym"), used(planned)
    assert week(planned)["askCoach"] is False
    at(monkeypatch, monday, hour=13)
    planned.post("/api/profile/focus-notes", json={"kind": "complaint", "text": "Neck hurts on the bike"})
    assert week(planned)["stale"] is True and week(planned)["askCoach"] is True and week(planned, 1)["askCoach"] is True
    change(planned, city, missing=[kit[0]])
    assert planned.post("/api/plan/still-fits").status_code == 204
    now = week(planned)  # that was about the note: the gym still lacks something
    assert now["askCoach"] is False and now["stale"] is True and now["lacks"] == [kit[0]]
    change(planned, city, missing=[])
    assert week(planned)["stale"] is False


def test_training_somewhere_else_counts_by_what_is_there(planned, monday, monkeypatch):
    at(monkeypatch, monday, hour=13)
    add(planned, "City Gym")
    home, kit = add(planned, "Home"), used(planned)
    planned.put(f"/api/gyms/{home['id']}/active")
    assert week(planned)["stale"] is False
    change(planned, home, missing=[kit[0]])
    assert week(planned)["lacks"] == [kit[0]]


def test_saving_a_form_without_a_change_leaves_the_plan_up_to_date(planned, monday, monkeypatch):
    at(monkeypatch, monday, hour=13)
    goal = planned.get("/api/profile").json()["statement"]
    days = [{k: d[k] for k in ("day", "on", "minutes")} for d in planned.get("/api/profile/availability").json()["days"]]
    planned.put("/api/profile", json={"statement": goal + " "})
    planned.put("/api/profile/availability", json={"days": days})
    assert week(planned)["stale"] is False
    planned.put("/api/profile/availability", json={"days": [{"day": days[0]["day"], "on": not days[0]["on"]}]})
    assert week(planned)["stale"] is True
