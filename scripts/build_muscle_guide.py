"""Bring the figure of the muscle guide (#/muscles) into the app (run by hand when the renders change).

    python3 scripts/build_muscle_guide.py <folder of the pictures>   # needs opencv-python-headless, numpy, pillow

The folder holds, all of one size:
- <body>-<view>.webp      the standing figure on a transparent ground; body male / female, view front, back, side and
                          side_arms_up (the arm beside the head, the ribs free)
- <body>-<view>-ids.png   the same picture as numbers: the grey value says which muscle is there, 0 is none
- ../muskeln.json         `ids_png`: the grey values of each muscle

What it does: writes frontend/assets/muscles/<body>-<view>.webp, cut to the figure with the same frame in every view, and
<body>-<view>.svg with one outline per muscle (`data-muscle` the key of frontend/js/utils/muscles-list.js, `data-area` how
much of it is seen). The app colours and enlarges the outlines, so the pictures carry no colour. The upper body of the
front view is also written small, as <body>-tile.webp, for the picture that leads there from Me.
"""
import json
import sys
from pathlib import Path

import cv2
import numpy as np
from PIL import Image

OUT = Path(__file__).resolve().parents[1] / "frontend" / "assets" / "muscles"
BODIES = ("male", "female")
VIEWS = {"front": "front", "back": "back", "side": "side", "side_arms_up": "open"}  # theirs: ours
MARGIN = 0.03  # of the height, around the figure
TILE = 400  # px, the small square picture
SEEN = 0.09  # a view that shows less of a muscle than this share of its best view leaves it out


def outline(mask: np.ndarray, left: int, top: int) -> str:
    """The muscle as one SVG path; specks are dropped, holes stay holes (evenodd)."""
    soft = cv2.GaussianBlur(mask, (0, 0), mask.shape[0] / 1600)
    found, _ = cv2.findContours((soft > 127).astype("uint8"), cv2.RETR_CCOMP, cv2.CHAIN_APPROX_NONE)
    parts = []
    for line in found:
        if cv2.contourArea(line) < 40 * (mask.shape[0] / 1600) ** 2:
            continue
        points = cv2.approxPolyDP(line, 0.7 * mask.shape[0] / 1600, True)[:, 0] - [left, top]
        steps = np.diff(points, axis=0)
        parts.append(f"M{points[0][0]} {points[0][1]}l" + " ".join(f"{x} {y}" for x, y in steps) + "z")
    return "".join(parts).replace(" -", "-")


def tile(body: str) -> None:
    front = Image.open(OUT / f"{body}-front.webp")
    top = round(0.12 * front.height)  # from the chin down
    front.crop((0, top, front.width, top + front.width)).resize((TILE, TILE), Image.LANCZOS).save(OUT / f"{body}-tile.webp", quality=84, method=6)


def build(folder: Path, body: str, values: dict[str, list[int]]) -> None:
    figures = {v: Image.open(folder / f"{body}-{v}.webp").convert("RGBA") for v in VIEWS}
    boxes = [f.getchannel("A").point(lambda a: 255 * (a > 8)).getbbox() for f in figures.values()]
    boxes[-1] = (boxes[-1][0], boxes[0][1], *boxes[-1][2:])  # a raised hand may leave the picture, the body stays as large
    w, h = figures["front"].size
    pad = round(MARGIN * h)
    left, top = max(0, min(b[0] for b in boxes) - pad), max(0, min(b[1] for b in boxes) - pad)
    right, bottom = min(w, max(b[2] for b in boxes) + pad), min(h, max(b[3] for b in boxes) + pad)
    area = {}
    masks = {}
    for v in VIEWS:
        numbers = np.array(Image.open(folder / f"{body}-{v}-ids.png"))
        assert numbers.shape == (h, w), f"{body}-{v}-ids.png has another size than the figure"
        masks[v] = {k: np.isin(numbers, grey).astype("uint8") * 255 for k, grey in values.items()}
        area[v] = {k: int((m > 0).sum()) for k, m in masks[v].items()}
    most = {k: max(area[v][k] for v in VIEWS) for k in values}
    for v, view in VIEWS.items():
        figures[v].crop((left, top, right, bottom)).save(OUT / f"{body}-{view}.webp", quality=86, method=6)
        lines = {k: outline(m, left, top) for k, m in masks[v].items() if area[v][k] > SEEN * most[k]}
        paths = "".join(f'<path data-muscle="{k}" data-area="{area[v][k]}" d="{line}"/>\n' for k, line in lines.items() if line)
        (OUT / f"{body}-{view}.svg").write_text(
            f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {right - left} {bottom - top}" fill-rule="evenodd" aria-hidden="true">\n'
            f"<!-- Outlines: BodyParts3D, (c) The Database Center for Life Science, CC BY 4.0, adapted -->\n{paths}</svg>\n", encoding="utf-8")
    tile(body)
    print(body, f"{right - left} x {bottom - top}", {VIEWS[v]: sum(n > SEEN * most[k] for k, n in a.items()) for v, a in area.items()},
          "nowhere:", [k for k, n in most.items() if not n])


if __name__ == "__main__":
    if len(sys.argv) != 2:
        sys.exit(__doc__)
    OUT.mkdir(parents=True, exist_ok=True)
    pictures = Path(sys.argv[1])
    greys = json.loads((pictures.parent / "muskeln.json").read_text(encoding="utf-8"))["ids_png"]
    for name in BODIES:
        if (pictures / f"{name}-front.webp").exists():
            build(pictures, name, greys)
        else:
            print(name, "is not in the folder, left as it is")
