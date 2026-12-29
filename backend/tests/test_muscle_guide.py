"""The muscle guide (#/muscles): texts, drawn outlines and the library's muscle names belong together."""
import re
from pathlib import Path

import pytest

from app.services.library import MUSCLES

FRONTEND = Path(__file__).resolve().parents[2] / "frontend"
LIST = (FRONTEND / "js/utils/muscles-list.js").read_text(encoding="utf-8")
ENTRY = re.compile(r"\{ key: '(\w+)', name: '([^']+)', latin: '([^']+)', does: '([^']+)', use: '([^']+)', app: '([^']+)' \}")


def test_every_entry_is_whole_and_known_to_the_library():
    entries = ENTRY.findall(LIST)
    assert len(entries) == LIST.count("{ key:") == len({e[0] for e in entries})
    assert {e[5] for e in entries} == set(MUSCLES)  # nothing of the library is missing from the guide


@pytest.mark.parametrize("body", ["male", "female"])
def test_every_muscle_is_drawn(body):
    assert (FRONTEND / f"assets/muscles/{body}-tile.webp").exists()  # leads there from Me
    drawn = set()
    for view in ("front", "back", "side", "open"):
        assert (FRONTEND / f"assets/muscles/{body}-{view}.webp").exists()
        svg = (FRONTEND / f"assets/muscles/{body}-{view}.svg").read_text(encoding="utf-8")
        paths = re.findall(r'<path data-muscle="(\w+)" data-area="(\d+)" d="(M[^"]*)"', svg)
        assert len(paths) == svg.count("<path") and "BodyParts3D" in svg
        drawn |= {key for key, _, _ in paths}
    assert drawn == {e[0] for e in ENTRY.findall(LIST)}
