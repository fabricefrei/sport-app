"""The timer of an exercise held for time (frontend/js/hold-clock.js) and what the session tells it."""
import json
import shutil
import subprocess
from pathlib import Path

import pytest

JS = Path(__file__).resolve().parents[2] / "frontend" / "js"


def play(script: str):
    """`plan`: 40 s with 45 s rest; times in seconds, the clock starts at 0."""
    code = f"""
    import * as c from {json.dumps((JS / 'hold-clock.js').as_uri())};
    const plan = {{ id: 'plank', set: 0, seconds: 40, sides: 1, rest: 45, past: false }};
    const at = (s) => 1e6 + s * 1000;
    console.log(JSON.stringify((() => {{ {script} }})()));
    """
    return json.loads(subprocess.run(["node", "--input-type=module", "-e", code], capture_output=True, text=True, check=True).stdout)


pytestmark = pytest.mark.skipif(not shutil.which("node"), reason="needs node")


def test_a_set_runs_by_itself_and_the_next_one_after_the_rest():
    assert play("""const r = c.begin(plan, at(0)); const first = [c.advance(r, at(9)), c.advance(r, at(10)), c.shown(r, at(20)), c.advance(r, at(50))];
        const n = c.restBefore({ ...plan, set: 1 }, at(50)); return [...first, n.phase, c.advance(n, at(94)), c.advance(n, at(95)), n.phase];""") == [
        None, {"what": "hold"}, {"seconds": 30, "share": 0.75}, {"what": "done", "seconds": 40}, "rest", None, {"what": "hold"}, "hold"]


def test_both_sides_are_one_set_and_the_shorter_one_counts():
    assert play("""const r = c.begin({ ...plan, sides: 2 }, at(0)); c.press(r, at(2)); const a = c.press(r, at(34)); const s = [r.side, r.phase];
        c.advance(r, at(39)); return [a, s, c.advance(r, at(79))];""") == [{"what": "switch"}, [1, "ready"], {"what": "done", "seconds": 32}]


def test_stopping_early_logs_what_was_held_and_a_false_start_nothing():
    assert play("const r = c.begin(plan, at(0)); c.advance(r, at(10)); return c.press(r, at(37));") == {"what": "done", "seconds": 27}
    assert play("const r = c.begin(plan, at(0)); c.advance(r, at(10)); return c.press(r, at(12));") == {"what": "early"}
    # on the second side the first one stays
    assert play("""const r = c.begin({ ...plan, sides: 2 }, at(0)); c.press(r, at(0)); c.press(r, at(40)); c.advance(r, at(45));
        return [c.press(r, at(46)), r.side, r.held];""") == [{"what": "switch"}, 1, [40]]


def test_past_the_target_it_counts_until_the_tap():
    assert play("""const r = c.begin({ ...plan, past: true }, at(0)); c.advance(r, at(10)); return [c.advance(r, at(50)), c.advance(r, at(60)),
        c.shown(r, at(62)), c.press(r, at(62))];""") == [{"what": "target"}, None, {"seconds": 52, "share": 1}, {"what": "done", "seconds": 52}]


def test_a_phone_that_slept_starts_nothing_by_itself():
    assert play("const r = c.begin(plan, at(0)); return c.advance(r, at(30));") == {"what": "lost"}
    assert play("const r = c.restBefore(plan, at(0)); return c.advance(r, at(60));") == {"what": "lost"}
    # the hold itself was held: only the other side is missing when there is one
    assert play("const r = c.begin(plan, at(0)); c.advance(r, at(10)); return c.advance(r, at(90));") == {"what": "done", "seconds": 40}
    assert play("const r = c.begin({ ...plan, sides: 2 }, at(0)); c.advance(r, at(10)); return c.advance(r, at(90));") == {"what": "lost"}


def test_a_longer_or_shorter_rest_and_starting_at_once():
    assert play("""const r = c.restBefore(plan, at(0)); c.moreRest(r, at(5), 15); const long = c.shown(r, at(5)).seconds;
        c.moreRest(r, at(50), -15); return [long, c.advance(r, at(50)), c.press(c.restBefore(plan, at(0)), at(3))];""") == [55, {"what": "hold"}, {"what": "ready"}]
