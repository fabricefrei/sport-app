"""The sample plans: every example week lies in its own frame, every plan can be started without the coach, later
weeks change by stage, the coach can take one as it is, and the app suggests what completes the training."""
import datetime as dt
import json
from types import SimpleNamespace

import pytest

from app.services import recommendation, sample_plans
from tests.ai.conftest import call
from tests.test_approach import approach
from tests.test_planning import ex, fresh, good, gym, monday, prog, sessions, setup, use, week  # noqa: F401
from tests.test_program import user_of

LIB = {e["slug"]: e for e in json.loads(sample_plans.LIBRARY_FILE.read_text())}
GROUPS = {"quads": ["quadriceps"], "hamstrings": ["hamstrings"], "glutes": ["glutes"], "chest": ["chest"],
          "back": ["lats", "middle back"], "shoulders": ["shoulders"], "calves": ["calves"]}
VARIANTS = [(p, v) for p in sample_plans.plans() for v in p["variants"]]
IDS = [f"{p['id']}-{v['id']}" for p, v in VARIANTS]


def start(client, plan, days, **extra):
    return client.post(f"/api/sample-plans/{plan}/start", json={"days": days, "weeks": 8} | extra)


def titles(client, offset):
    return [s["title"] for s in sessions(client, offset)]


@pytest.mark.parametrize(("p", "v"), VARIANTS, ids=IDS)
def test_every_example_lies_in_its_frame(p, v):
    f, often = p["frame"], v["per_week"]
    assert p["weeks"]["min"] <= p["weeks"]["value"] <= p["weeks"]["max"]
    assert set(p["sources"]) <= set(sample_plans.load()["sources"]) and p["sources"]
    assert [st["from_week"] for st in v["stages"]] == sorted({st["from_week"] for st in v["stages"]})
    assert v["stages"][0]["from_week"] == 1 and v["stages"][-1]["from_week"] <= p["weeks"]["value"]
    for i, st in enumerate(v["stages"]):
        rows = st["sessions"] * (often[0] if v.get("repeat") else 1)
        assert v.get("repeat") or max(s.get("slot", k) for k, s in enumerate(st["sessions"])) < often[0]
        if p["kind"] == "endurance":
            if p.get("taper") and i == len(v["stages"]) - 1:
                continue  # the lighter last week lies below the frame on purpose
            minutes = [s["minutes"] for s in rows]
            hard = sum(x["minutes"] for s in rows for x in s["steps"] if x["zone"] >= 4)
            assert f["sessions"][0] <= often[0] <= often[1] <= f["sessions"][1]
            assert f["week"][0] <= sum(minutes) <= f["week"][1] and f["longest"][0] <= max(minutes) <= f["longest"][1]
            assert f["hard"][0] <= hard <= f["hard"][1] and 100 * (1 - hard / sum(minutes)) >= f["easy"] - 0.5
            continue
        assert all(f["minutes"][0] <= s["minutes"] <= f["minutes"][1] for s in rows)
        count = dict.fromkeys(GROUPS, 0.0)
        for x in (x for s in rows for x in s["exercises"]):
            e = LIB[x["exercise"]]
            assert all(a in LIB for a in x["alternatives"]) and (e["logging"] == "seconds") == ("hold_seconds" in x)
            if "reps" in x:
                assert f["reps"][0] <= x["reps"] <= f["reps"][1], x
            for g, muscles in GROUPS.items():
                main, helps = set(e["primary"]) & set(muscles), set(e["secondary"] or []) & set(muscles)
                count[g] += x["sets"] * (1 if main else 0.5 if helps else 0)
        for g in ("quads", "hamstrings", "glutes", "chest", "back"):
            if g in f["sets"]:
                assert f["sets"][g][0] <= count[g] <= f["sets"][g][1], (g, count[g])


@pytest.mark.parametrize(("p", "v"), VARIANTS, ids=IDS)
def test_every_plan_starts_without_the_coach(fresh, monday, p, v):
    view = fresh.get(f"/api/sample-plans/{p['id']}").json()
    days = view["start"]["days"][v["id"]]
    r = start(fresh, p["id"], days, variant=v["id"], weeks=p["weeks"]["value"])
    assert r.status_code == 200, r.text
    program = r.json()["program"]
    assert program["name"] == p["name"] and program["weeks"] == p["weeks"]["value"]
    assert [i for i, d in enumerate(program["days"]) if d["workouts"]] == sorted(
        days if v.get("repeat") or len(v["stages"][0]["sessions"]) == len(days)
        else [days[s["slot"]] for s in v["stages"][0]["sessions"]])
    assert [x["week"] for x in program["later"]] == [st["from_week"] for st in v["stages"][1:]]
    last = v["stages"][-1]
    planned = titles(fresh, p["weeks"]["value"] - 1)
    assert planned == [s["title"] for s in last["sessions"]] * (len(days) if v.get("repeat") else 1)
    assert fresh.get("/api/program/draft").json()["program"]["byYou"] is True


def test_the_list_and_one_plan(fresh):
    data = fresh.get("/api/sample-plans").json()
    assert len(data["plans"]) == 21 and data["plans"][0] == {
        "id": "one-day-strength", "kind": "strength", "name": "One day a week", "dose": "1 × 50 min"}
    assert data["fit"]["id"] == "first-steps"  # nothing trained yet
    race = fresh.get("/api/sample-plans/race").json()
    assert [st["name"] for st in race["variants"][0]["stages"]][-1] == "Weeks 10–11"
    assert race["variants"][0]["stages"][0]["days"][0]["items"][1] == {"name": "Hard 5 × 3 min", "dose": "Z5, 2 min easy between"}
    sources = race["texts"][-1]["lines"]
    assert "url" not in sources[0] and all(line["url"].startswith("https://") for line in sources[1:])
    assert fresh.get("/api/sample-plans/nope").status_code == 404
    assert start(fresh, "full-body-twice", [0]).json()["detail"] == "full-body-twice: choose 2 days, not 1."
    assert start(fresh, "walk-to-run", [0, 2, 4], sport="swim").status_code == 422
    assert start(fresh, "nope", [0]).status_code == 422


def test_a_strength_plan_joins_the_endurance_there_is(fresh):
    assert start(fresh, "get-fitter", [1, 3, 5], sport="ride").status_code == 200
    choices = fresh.get("/api/sample-plans/full-body-twice").json()["start"]
    assert choices["keep"] == "Keep endurance" and not {1, 5} & set(choices["days"]["free"])  # away from the hard day
    p = start(fresh, "full-body-twice", [0, 3], keep=True).json()["program"]
    kinds = [w["kind"] for d in p["days"] for w in d["workouts"]]
    assert kinds.count("strength") == 2 and kinds.count("endurance") == 3
    assert [g["goal"] for g in p["goals"]] == ["Get stronger all over", "Raise your VO2max"]
    assert p["later"][0]["week"] == 5 and {w["kind"] for w in p["later"][0]["workouts"]} == {"endurance"}
    assert p["recommendation"]["reached"] is False and "149 of 150" in p["recommendation"]["lines"][0]
    assert "4 × 8 min hard" in titles(fresh, 4) and "Full body B" in titles(fresh, 4)
    # the neck add-on stays next to everything, and without keep the plan stands alone
    p = start(fresh, "neck-back", [2, 4], keep=True).json()["program"]
    assert [w["title"] for d in p["days"] for w in d["workouts"]].count("Neck, upper back, core") == 2
    assert sum(len(d["workouts"]) for d in p["days"]) == 7
    assert sum(len(d["workouts"]) for d in start(fresh, "neck-back", [2, 4]).json()["program"]["days"]) == 2


def test_missing_equipment_is_swapped(fresh):
    gym_id = fresh.post("/api/gyms", json={"name": "Small gym"}).json()[0]["id"]
    for item in ("Leg press machine", "Cable machine"):
        fresh.post(f"/api/gyms/{gym_id}/missing", json={"item": item})
    p = start(fresh, "first-steps", [0, 3]).json()["program"]
    used = [x["id"] for x in p["days"][0]["workouts"][0]["exercises"]]
    assert len(used) == len(set(used)) == 12
    assert not [s for s in used if LIB[s]["equipment"] in ("Leg press machine", "Cable machine")]


def test_the_editor_keeps_later_stages_on_the_moved_days(fresh):
    start(fresh, "get-fitter", [1, 3, 5], sport="run")
    draft = fresh.get("/api/program/draft").json()["program"]
    for w in draft["workouts"]:
        w["day"] = {"tue": "mon", "thu": "wed", "sat": "sun"}[w["day"]]
        w["exercises"] = []
    body = {"name": draft["name"], "weeks": 8, "workouts": draft["workouts"]}
    p = fresh.put("/api/program", json=body).json()["program"]
    assert [w["day"] for w in p["later"][0]["workouts"]] == ["Mon", "Wed", "Sun"]
    assert p["days"][0]["workouts"][0]["steps"][1]["label"] == "Interval 1"
    # a program without endurance has no endurance stage
    own = {"day": "mon", "kind": "strength", "title": "Legs", "minutes": 30, "exercises": [{"id": "leg-press", "sets": 3, "reps": 8}]}
    assert fresh.put("/api/program", json=body | {"workouts": [own]}).json()["program"]["later"] == []


def test_the_coach_reads_them_and_takes_one_as_it_is(fresh, use, monday):
    setup(fresh)
    fresh.put("/api/profile/availability", json={"days": [{"day": d, "on": True, "minutes": 0} for d in ("Mon", "Tue", "Thu", "Sat")]})
    fake = use([[call("propose_approach", approach(plans=["full-body-twice", "get-fitter"]))]])
    fresh.post("/api/coach/approach")
    assert '"first-steps"' in fake.calls[0]["messages"][-1].text  # the short list goes with the request
    plan = prog(good(monday)) | {"workouts": [], "from_plans": [
        {"plan": "full-body-twice", "variant": "machines", "days": ["mon", "thu"]},
        {"plan": "get-fitter", "days": ["tue", "thu", "sat"], "sport": "ride"}]}
    fake = use([[call("propose_program", plan)]])
    fresh.post("/api/coach/proposal/confirm")
    assert fresh.get("/api/plan/job").json()["status"] == "done"
    request = json.loads(fake.calls[0]["messages"][-1].text)
    assert [p["id"] for p in request["sample_plans_in_full"]] == ["full-body-twice", "get-fitter"]
    assert '"plans": ["full-body-twice", "get-fitter"]' in fake.calls[0]["system"].context
    assert [st["week"] for st in fresh.get("/api/program").json()["program"]["later"]] == [5]
    assert "4 × 8 min hard" in titles(fresh, 4)
    # in the chat: the list, one in full, and a wrong id is said
    fake = use([[call("get_sample_plans", {})], [call("get_sample_plans", {"ids": ["race"]}, "c2")],
                [call("get_sample_plans", {"ids": ["x"]}, "c3")], "This one."])
    fresh.post("/api/coach/messages", json={"text": "Which plan suits me?"})
    answers = [c["messages"][-1].tool_results[0].content for c in fake.calls[1:]]
    assert len(json.loads(answers[0])["sample_plans"]) == 21 and "Hard 5 × 3 min" in str(json.loads(answers[1]))
    assert "Unknown sample plan" in answers[2]


def test_stages_the_coach_writes_are_checked_and_said_once(fresh, use, monday):
    from app.ai.planner import ToolRejected
    from app.ai.tools import ToolArgumentError, validate_args
    from app.db import SessionLocal
    from app.services import programs

    setup(fresh)
    base = prog(good(monday), weeks=4)
    run = next(w for w in base["workouts"] if w["kind"] == "endurance")
    with SessionLocal() as db:
        user = user_of(db)
        ok = validate_args("propose_program", base | {"stages": [{"from_week": 3, "kind": "endurance", "workouts": [run]}]})
        programs.check(db, user, ok, monday)
        late = validate_args("propose_program", base | {"stages": [{"from_week": 9, "kind": "endurance", "workouts": [run]}]})
        with pytest.raises(ToolRejected, match="A stage starts in week 9"):
            programs.check(db, user, late, monday)
        bad = {**gym(), "day": "mon", "exercises": [{"exercise": "no-such", "sets": 3, "reps": 8, "why": "x"}]}
        wrong = validate_args("propose_program", base | {"stages": [{"from_week": 2, "kind": "strength", "workouts": [
            {k: v for k, v in bad.items() if k in ("day", "kind", "title", "minutes", "exercises")}]}]})
        with pytest.raises(ToolRejected, match="from week 2, "):
            programs.check(db, user, wrong, monday)
    with pytest.raises(ToolArgumentError, match="takes only strength"):
        validate_args("propose_program", base | {"stages": [{"from_week": 2, "kind": "strength", "workouts": [run]}]})


def activity(day, sport, minutes, zones=None, kind="endurance", **extra):
    from app.models import Activity
    from app.services import clock
    return Activity(kind=kind, title=extra.get("title", sport), source="garmin", external_id=f"{sport}{day}", minutes=minutes,
                    start=clock.at(day, 18), metrics={"sport": sport, **({"hr_zone_minutes": zones} if zones else {})})


@pytest.mark.parametrize(("sports", "strength", "plan"), [
    ({"running": 2}, 0, "strength-runners"), ({"cycling": 3}, 0, "strength-cyclists"), ({"soccer": 1}, 0, "full-body-twice"),
    ({"soccer": 2, "running": 1}, 0, "one-day-strength"), ({"bouldering": 1}, 0, "one-day-strength"),
    ({"yoga": 1}, 0, "first-steps"), ({"lap_swimming": 1}, 0, "full-body-twice"), ({"hiking": 1}, 0, "full-body-twice"),
    ({}, 2, "short-and-long"), ({}, 4, "endurance-once"), ({"running": 3}, 2, None), ({}, 0, "first-steps"),
])
def test_what_would_complete_the_training(fresh, sports, strength, plan):
    from app.db import SessionLocal
    from app.services import clock, training_base

    today = clock.today()
    with SessionLocal() as db:
        user = user_of(db)
        for w in range(4):
            days = iter(range(7))
            for sport, n in [*sports.items(), ("strength_training", strength)]:
                for _ in range(n):
                    a = activity(today - dt.timedelta(days=7 * w + next(days)), sport, 60,
                                 kind="strength" if sport == "strength_training" else "endurance")
                    a.user_id = user.id
                    db.add(a)
        db.commit()
        hint = training_base.suggestion(db, user)
        assert (hint or {}).get("plan") == plan
        base = training_base.summary(db, user)
        assert not sports or base["sports"][0]["longest_in_30_days"] == 60
    assert ((fresh.get("/api/sample-plans").json()["fit"] or {}).get("id")) == plan


def test_counted_minutes_follow_the_swiss_recommendation(fresh):
    steps = lambda *zones: [{"steps": [{"zone": z, "minutes": 10} for z in zones]}]  # noqa: E731
    assert recommendation.minutes(steps(1, 2, 3, 4, 5)) == 60
    a = SimpleNamespace(metrics={"hr_zone_minutes": {"below": 5, "z1": 10, "z2": 20, "z4": 9}}, minutes=44)
    from app.services import training_base
    assert training_base._counted(a, None) == 38 and training_base._hard(a, None)
    assert recommendation.view(150, 2)["value"] == "Reached"
    assert len(recommendation.view(100, 1)["lines"]) == 4
