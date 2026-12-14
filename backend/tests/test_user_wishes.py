"""The whole goal text reaches the coach, and the wishes in it (rest days, a gentle start, a trip, only a stretch
today) are kept: the coach writes them into the program (rest days, ramp_up, dated exceptions) and the app keeps
them when it fills a week (fake provider)."""
import datetime as dt

from app.ai.context import build_context
from tests.ai.conftest import call
from tests.test_planning import STRETCH, ex, fresh, gym, monday, prog, run, sessions, use, week  # noqa: F401
from tests.test_training_rules import DAYS, ride

DIRK = (
    "Gym: health, i have an acceptable amount of strengh after almost 3 years of training that i mainly want to keep "
    "for now, appart from my 'problem areas'. Problem areas: core strengh and a little neck from office work (weak) and "
    "especially to support my cycling Endurance: thats my main focus right now, i want to become more fit (higher vo2max "
    "maybe as a marker, currently according to my garmin around 45). I have a road bike and jogging gear, i generally "
    "prefer the bike unless the weather is rough. I have a powermeter on my bike so i can ride to power data, however i "
    "habe not done an ftp test yet. Stretching: i need to improve my hip mobility both for cycling and to compensate my "
    "office work. For the first week consider a trip from the 20.12. to 22.12 where i cant train and dont want to be too "
    "sore. Also start gentle as i have not been doing a lot of sports lately. While i am generaly free to do sport every "
    "day i would like 2 rest days per week, stretching during rest days is fine. I will do a stretch today")


def every_day(c, text=DIRK):
    assert c.put("/api/profile", json={"statement": text}).status_code == 200
    r = c.put("/api/profile/availability", json={"days": [{"day": d, "on": True, "minutes": 0} for d in DAYS]})
    assert r.status_code == 200, r.text


def with_limits(plan, **limits):
    return plan | {"limits": limits}


def feedback(fresh, use, plan, fix):
    fake = use([[call("propose_program", prog(plan))], [call("propose_program", prog(fix), "c2")], "Done."])
    fresh.post("/api/plan/generate", json={})
    result = fake.calls[1]["messages"][-1].tool_results[0]
    return fake, (result.content if result.is_error else "")


def gentle(m, **extra):
    """A gentle week with two rest days and nothing on Sunday."""
    return week(m, **({"mon": [gym()], "tue": [ride(60)], "wed": [STRETCH], "thu": [run()], "fri": [ride(75)],
                       "sat": [STRETCH]} | extra))


def test_the_whole_goal_text_and_the_day_it_was_written_reach_the_coach(fresh, use, monday):
    assert len(DIRK) > 1000
    every_day(fresh)
    rules = {"rest_days_per_week": 2, "ramp_up": True, "day_rules": [{"date": (monday + dt.timedelta(days=6)).isoformat(),
                                                                      "allow": "nothing", "why": "trip 20-22 Dec"}]}
    fake = use([[call("propose_program", prog(with_limits(gentle(monday), **rules)))], "Done."])
    fresh.post("/api/plan/generate", json={})
    assert fresh.get("/api/plan/job").json()["status"] == "done"
    context = fake.calls[0]["system"].context
    assert "I will do a stretch today" in context and "2 rest days per week" in context
    assert '"goal_written": "' in context
    assert "I will do a stretch today" in str(fresh.get("/api/coach/view").json())  # What the coach sees: all of it


def test_long_goals_are_not_cut():
    ctx, _ = build_context({"goal": "x" * 1500 + " end", "goal_written": "2026-12-13"})
    assert ctx["goal"].endswith(" end") and ctx["goal_written"] == "2026-12-13"


def plan_of(c, offset=0):
    """Weekday id ("mon") -> [(kind, title)] of that week."""
    return {d["id"]: [(x["kind"], x["title"]) for x in d["sessions"]] for d in c.get(f"/api/plan/week?offset={offset}").json()["days"]}


def test_a_dated_wish_outside_the_program_goes_back_to_the_coach(fresh, use, monday):
    every_day(fresh)
    late = (monday + dt.timedelta(weeks=20)).isoformat()
    rules = {"day_rules": [{"date": late, "allow": "nothing", "why": "trip"}]}
    _, said = feedback(fresh, use, with_limits(gentle(monday), **rules), gentle(monday))
    assert f"Exception {late} (trip) is outside the program" in said


def test_a_day_the_user_cannot_train_stays_empty(fresh, use, monday):
    every_day(fresh)
    sun = (monday + dt.timedelta(days=6)).isoformat()
    rules = {"day_rules": [{"date": sun, "allow": "nothing", "why": "trip"}]}
    use([[call("propose_program", prog(with_limits(gentle(monday, sun=[STRETCH]), **rules)))]])
    fresh.post("/api/plan/generate", json={})
    assert fresh.get("/api/plan/job").json()["status"] == "done"
    assert plan_of(fresh)["sun"] == []
    fresh.post("/api/plan/generate", json={"week": "next"})  # the wish is for that Sunday only
    assert plan_of(fresh, 1)["sun"] == [("mobility", "Evening stretch")]


def test_only_a_stretch_today_and_an_easy_day_before_a_trip(fresh, use, monday):
    every_day(fresh)
    mon, sat = monday.isoformat(), (monday + dt.timedelta(days=5)).isoformat()
    rules = {"day_rules": [{"date": mon, "allow": "stretch", "why": "I will do a stretch today"},
                           {"date": sat, "allow": "easy", "why": "not sore for the trip"}]}
    plan = with_limits(gentle(monday, mon=[gym(), STRETCH]), **rules)
    plan["days"][5]["sessions"] = [gym("Legs", [ex("barbell-squat", 3, 6), ex("romanian-dead-lift", 3, 8)]), run()]
    use([[call("propose_program", prog(plan))]])
    fresh.post("/api/plan/generate", json={})
    got = plan_of(fresh)
    assert got["mon"] == [("mobility", "Evening stretch")]
    assert got["sat"] == [("endurance", "Easy run")]  # no leg day, the intervals made easy
    fresh.post("/api/plan/generate", json={"week": "next"})
    assert [k for k, _ in plan_of(fresh, 1)["sat"]] == ["strength", "endurance"]


def test_rest_days_a_week_are_kept(fresh, use, monday):
    every_day(fresh)
    busy = week(monday, mon=[gym()], tue=[ride(60)], wed=[ride(45)], thu=[run()], fri=[ride(60)], sat=[ride(90)],
                sun=[STRETCH])
    _, said = feedback(fresh, use, with_limits(busy, rest_days_per_week=2),
                       with_limits(gentle(monday), rest_days_per_week=2))
    assert "wants 2 rest days a week" in said and "the plan has 1" in said


def test_a_gentle_start_makes_only_the_first_week_lighter(fresh, use, monday):
    every_day(fresh)
    hard = week(monday, mon=[gym()], tue=[run()], thu=[STRETCH], fri=[run()], sat=[ride(120)])
    use([[call("propose_program", prog(with_limits(hard, ramp_up=True)))]])
    fresh.post("/api/plan/generate", json={})
    first = sessions(fresh)
    assert [s["title"] for s in first if s["kind"] == "endurance"] == ["VO2max intervals", "Easy run", "Long Z2 ride"]
    squat = fresh.get(f"/api/sessions/{first[0]['id']}").json()["exercises"][0]
    assert squat["sets"] == 2  # one set less in the first week
    fresh.post("/api/plan/generate", json={"week": "next"})
    nxt = sessions(fresh, 1)
    assert [s["title"] for s in nxt if s["kind"] == "endurance"] == ["VO2max intervals", "VO2max intervals", "Long Z2 ride"]
    assert fresh.get(f"/api/sessions/{nxt[0]['id']}").json()["exercises"][0]["sets"] == 3
