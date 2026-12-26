"""The icon and the picture the frontend picks for the name of a sport (js/utils/kind-icon.js, sport-art/words.js)."""

import json
import shutil
import subprocess
from pathlib import Path

import pytest

from app.services import activities, garmin_sync, training_base

JS = Path(__file__).resolve().parents[2] / "frontend" / "js"
# name: (icon, movement of the picture); None = no sport the picture knows
NAMES = {
    "Ballet": ("gymnastics", "dance"), "Ballett": ("gymnastics", "dance"), "Kinderballett": ("gymnastics", "dance"),
    "Ballroom": ("gymnastics", "dance"), "Tanzen gehen": ("gymnastics", "dance"), "Aerobik": ("gymnastics", "dance"),
    "Volleyball": ("ball-volleyball", "volleyball"), "Fussball": ("ball-football", "football"),
    "Völkerball": ("ball-volleyball", "volleyball"), "Unihockey": ("play-football", "floorball"),
    "Ice hockey": ("ice-skating", "floorball"), "Frisbee": ("disc-golf", "handball"), "Skipping": ("jump-rope", "skip"),
    "Skiing": ("ski-jumping", "downhill"), "Langlauf": ("ski-jumping", "ski"), "Distanzlauf": ("run", "run"),
    "Lange Distanz": ("user", None), "Wettkampf": ("user", None), "Schwimmabend": ("swimming", "swim"),
    "Schwimmen gehen": ("swimming", "swim"), "Shuttle run": ("run", "run"), "Intervals": ("run", "run"),
    "mountain_biking": ("bike", "ride"), "Rennrad": ("bike", "ride"), "Bikram yoga": ("yoga", "yoga"),
    "Alpine hike": ("trekking", "hike"), "Nordic walking": ("trekking", "hike"), "Stairs": ("walk", "hike"),
}


@pytest.mark.skipif(not shutil.which("node"), reason="needs node")
def test_icon_and_picture_fit_the_name() -> None:
    script = f"""
      import {{ iconName }} from '{(JS / "utils/kind-icon.js").as_uri()}';
      import {{ sportOf }} from '{(JS / "components/sport-art/words.js").as_uri()}';
      const names = {json.dumps(list(NAMES))};
      console.log(JSON.stringify(names.map((title) => [title, [iconName({{ kind: 'other', title }}), sportOf(title) ?? null]])));
    """
    done = subprocess.run(["node", "--input-type=module", "-e", script], capture_output=True, text=True, check=True)
    assert {name: tuple(found) for name, found in json.loads(done.stdout)} == NAMES


def test_skipping_is_no_skiing() -> None:
    assert activities.kind_of("Rope skipping") == ("other", "jump_rope")
    assert activities.kind_of("Gymnastics class") == ("other", "gymnastics")
    assert activities.kind_of("Skiing") == ("other", "downhill")
    assert activities.kind_of("Gym") == ("strength", "gym")
    assert garmin_sync.sport_for("rope_skipping") == ""
    assert garmin_sync.sport_for("mountain_biking") == garmin_sync.sport_for("e_bike_fitness") == "ride"


def test_ballet_is_dancing_and_no_ball_sport() -> None:
    for name in ("Ballet", "Ballett", "dancing", "Tanzen", "Aerobik"):
        assert training_base.sport_of(name) == "dance"
        assert activities.kind_of(name)[0] == "other"
    assert training_base.sport_of("Volleyball") == "team"
    assert training_base.sport_of("Lange Distanz") == "other"
