"""The clock of an endurance workout on the phone (frontend/js/interval-clock.js)."""
import json
import random
import shutil
import subprocess
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[2]
JS = ROOT / "frontend" / "js"
ANDROID = ROOT / "android" / "app" / "src" / "main" / "java" / "io" / "github" / "fabricefrei" / "sportapp"
M = 60_000


def play(script: str):
    """`steps`: warm-up 5 min, two hard parts of 4 min with 3 min between, cool-down 5 min; the clock starts at 0 + M."""
    code = f"""
    import * as c from {json.dumps((JS / 'interval-clock.js').as_uri())};
    const M = {M}; const s = (kind, minutes, zone, label = '') => ({{ kind, minutes, zone, label }});
    const steps = [s('warmup', 5, 2, 'Warm-up'), s('work', 4, 5, 'Interval 1'), s('recover', 3, 1, 'Recovery'), s('work', 4, 5, 'Interval 2'), s('cooldown', 5, 1)];
    const at = (m) => M + m * M;
    const out = (() => {{ {script} }})();
    console.log(JSON.stringify(out));
    """
    return json.loads(subprocess.run(["node", "--input-type=module", "-e", code], capture_output=True, text=True, check=True).stdout)


pytestmark = pytest.mark.skipif(not shutil.which("node"), reason="needs node")


def test_it_goes_on_by_itself_and_catches_up_after_sleep():
    run, news, left = play("const r = c.begin(steps, at(0)); const n = c.advance(r, at(10)); return [r, n, [c.leftOf(r, at(10)), c.leftInAll(r, at(10))]];")
    assert run["i"] == 2 and news == [{"what": "step", "at": 6 * M}, {"what": "step", "at": 10 * M}]
    assert left == [2 * M, 11 * M]
    run, parts, trained = play("const r = c.begin(steps, at(0)); c.advance(r, at(60)); return [r, c.hardParts(r, at(60)), c.trained(r, at(60))];")
    assert run["over"] == 22 * M and trained == 21 * M
    assert parts == [{"at": "1970-01-01T00:06:00.000Z", "seconds": 240}, {"at": "1970-01-01T00:13:00.000Z", "seconds": 240}]


def test_pause_is_not_training_and_the_rest_moves_back():
    run, trained, parts = play("""const r = c.begin(steps, at(0)); c.advance(r, at(6)); c.pause(r, at(6)); c.advance(r, at(8));
        c.play(r, at(8)); c.advance(r, at(11.5)); return [r, c.trained(r, at(11.5)), c.hardParts(r, at(11.5))];""")
    assert run["i"] == 2 and run["end"] == (1 + 14) * M and trained == 9.5 * M
    assert parts == [{"at": "1970-01-01T00:06:00.000Z", "seconds": 360}]  # on the watch the time went on


def test_the_hard_part_waits_for_a_tap():
    run, started, trained = play("""const r = c.begin(steps, at(0), { waitHard: true }); const n = c.advance(r, at(7));
        const waits = { ...r, news: n }; c.play(r, at(7)); return [waits, r, c.trained(r, at(7))];""")
    assert run["i"] == 0 and run["waiting"] == 6 * M and run["news"] == [{"what": "wait", "at": 6 * M}]
    assert started["i"] == 1 and started["end"] == (1 + 7 + 4) * M and trained == 7 * M


def test_back_repeats_the_step_or_goes_to_the_one_before():
    again, before, parts = play("""const a = c.begin(steps, at(0)); c.advance(a, at(6)); c.back(a, at(6));
        const b = c.begin(steps, at(0)); c.advance(b, at(5)); c.back(b, at(5)); c.advance(a, at(10)); return [a, b, c.hardParts(a, at(10))];""")
    assert before["i"] == 0 and again["i"] == 2
    assert parts == [{"at": "1970-01-01T00:07:00.000Z", "seconds": 240}]  # the one that was done to the end
    assert play("const r = c.begin(steps, at(0)); for (let k = 0; k < 5; k += 1) c.skip(r, at(1)); return r;")["over"] == 2 * M


def test_what_it_says():
    assert play("return steps.map((_x, i) => c.placeOf(steps, i));") == [
        "2 intervals to come", "Interval 1 of 2", "After interval 1 of 2", "Interval 2 of 2", "2 intervals done"]
    assert play("return steps.map(c.nameOf);") == ["Warm-up", "Hard", "Easy", "Hard", "Cool-down"]
    assert play("return [c.spokenNow(steps, 3), c.spokenNext(steps[2]), c.spokenNow([s('work', 1, 2, 'Long steady ride in zone 2')], 0)];") == [
        "Interval 2 of 2. Hard, 4 minutes.", "Next: easy, 3 minutes.", "Steady, 1 minute."]
    assert play("const w = [s('work', 1, 2, 'Run'), s('recover', 1, 1, 'Walk'), s('work', 1, 2, 'Run')]; return w.map((_x, i) => [c.nameOf(w[i]), c.placeOf(w, i)]);") == [
        ["Run", "Run 1 of 2"], ["Walk", "After run 1 of 2"], ["Run", "Run 2 of 2"]]


TWIN = """
package io.github.fabricefrei.sportapp;
import java.util.stream.Collectors;
public class Twin {
    public static void main(String[] played) {
        IntervalClock c = new IntervalClock();
        for (String step : played[0].split(",")) {
            String[] s = step.split(":", -1);
            c.steps.add(new IntervalClock.Step(s[0], s[3], Integer.parseInt(s[1]), Integer.parseInt(s[2])));
        }
        c.left = c.step().length(); c.visit = 1; c.play(1000);
        for (int k = 1; k < played.length; k++) {
            String[] move = played[k].split("@");
            long now = Long.parseLong(move[1]);
            String news = c.advance(now).stream().map(n -> n.what.name().toLowerCase() + n.at).collect(Collectors.joining(","));
            switch (move[0]) {
                case "toggle": if (c.end != null) c.pause(now); else c.play(now); break;
                case "skip": c.skip(now); break;
                case "back": c.back(now); break;
                case "wait": c.waitHard = !c.waitHard; break;
                default:
            }
            String log = c.log.stream().map(x -> x.i + "-" + x.visit + "-" + x.from + "-" + x.to).collect(Collectors.joining(","));
            System.out.println(String.join("|", "" + c.i, "" + c.visit, "" + c.end, "" + c.left, "" + c.waiting, "" + c.over, news, log,
                "" + c.leftOf(now), "" + c.leftInAll(now), c.placeOf(c.i), IntervalClock.nameOf(c.step()), c.spokenNow(),
                c.next() == null ? "" : IntervalClock.spokenNext(c.next())));
        }
    }
}
"""


@pytest.mark.skipif(not shutil.which("javac"), reason="needs a JDK")
def test_the_android_twin_keeps_the_same_time(tmp_path):
    """The locked phone counts with IntervalClock.java: the same taps lead to the same state, every time."""
    (tmp_path / "Twin.java").write_text(TWIN)
    subprocess.run(["javac", "-d", str(tmp_path), str(ANDROID / "IntervalClock.java"), str(tmp_path / "Twin.java")], check=True, capture_output=True)
    shapes = [[("warmup", 5, 2, "Warm-up"), ("work", 4, 5, "Interval 1"), ("recover", 3, 1, "Recovery"), ("work", 4, 5, ""), ("cooldown", 5, 1, "")],
              [("warmup", 2, 1, ""), ("work", 40, 2, "Long steady ride in zone 2"), ("cooldown", 3, 1, "")],
              [("work", 1, 2, "Run"), ("recover", 1, 1, "Walk"), ("work", 1, 2, "Run"), ("recover", 1, 1, "Walk"), ("work", 1, 3, "Run")]]
    chance = random.Random(4)
    for steps in shapes:
        now, moves = 1000, []
        for _ in range(60):
            now += chance.choice([300, 2000, 40_000, 200_000])
            moves.append((chance.choice(["look", "look", "look", "toggle", "toggle", "skip", "back", "wait"]), now))
        java = subprocess.run(["java", "-cp", str(tmp_path), "io.github.fabricefrei.sportapp.Twin", ",".join(f"{k}:{m}:{z}:{t}" for k, m, z, t in steps),
                               *(f"{what}@{at}" for what, at in moves)], check=True, capture_output=True, text=True).stdout.splitlines()
        page = play(f"""const w = {json.dumps(steps)}.map(([k, m, z, l]) => s(k, m, z, l)); const r = c.begin(w, 1000);
            return {json.dumps(moves)}.map(([what, now]) => {{
              const news = c.advance(r, now).map((n) => n.what + n.at).join(',');
              if (what === 'toggle') {{ if (r.end) c.pause(r, now); else c.play(r, now); }}
              if (what === 'skip' || what === 'back') c[what](r, now);
              if (what === 'wait') r.waitHard = !r.waitHard;
              const log = r.log.map((x) => [x.i, x.visit, x.from, x.to].join('-').replace(/-$/, '-null')).join(',');
              const next = w[r.i + 1];
              return [r.i, r.visit, r.end, r.left, r.waiting, r.over, news, log, c.leftOf(r, now), c.leftInAll(r, now),
                c.placeOf(w, r.i), c.nameOf(w[r.i]), c.spokenNow(w, r.i), next ? c.spokenNext(next) : ''].map(String).join('|');
            }});""")
        assert java == page
