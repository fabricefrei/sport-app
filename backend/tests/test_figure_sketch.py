"""The server's sketch of a pose (services/figure_sketch.py) must place the joints where the browser's figure
does. tests/fixtures/figure_joints.json holds the joint positions of the shipped poses as computed by
frontend/js/components/line-figure.js (male body); make it again when the maths changes there."""
import json
from pathlib import Path

import pytest

from app.services import figure_sketch
from app.services.library import RIGS_FILE

RIGS = json.loads(RIGS_FILE.read_text(encoding="utf-8"))
EXPECTED = json.loads((Path(__file__).parent / "fixtures" / "figure_joints.json").read_text(encoding="utf-8"))


@pytest.mark.parametrize("slug", sorted(RIGS))
def test_joints_match_the_browser_figure(slug):
    for which in ("start", "end"):
        got = figure_sketch.joints(RIGS[slug], which)
        for name, want in EXPECTED[slug][which].items():
            assert got[name] == pytest.approx(want, abs=0.05), f"{slug} {which} {name}"


def test_sketch_is_one_png_with_both_pictures():
    png = figure_sketch.sketch(RIGS["barbell-hip-thrust"])
    assert png[:8] == b"\x89PNG\r\n\x1a\n" and 5_000 < len(png) < 200_000
    width = int.from_bytes(png[16:20], "big")
    assert width == 1000
