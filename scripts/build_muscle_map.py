"""Build the muscle map, front and back in one drawing, for both bodies (run by hand when the figure changes).

    python3 scripts/build_muscle_map.py <folder of the pictures>   # needs opencv-python-headless, numpy, pillow

The folder is like the one for scripts/build_muscle_guide.py, with the arms a little away from the body so that the hands
leave the thighs free: <body>-<view>.webp (the figure on a transparent ground), <body>-<view>-ids.png (the grey value says
which muscle is there) and ../muskeln.json (`ids_png`), body male / female, view front / back.

What it does: writes frontend/assets/svg/muscle-map.svg and muscle-map-female.svg, flat shapes without a colour of their
own. One path per muscle of the exercise library (`data-muscle`), and in `data-places` where the line of a muscle's name ends (js/components/named-map.js).
"""
import json
import sys
from pathlib import Path

import cv2
import numpy as np
from PIL import Image

OUT = Path(__file__).resolve().parents[1] / "frontend" / "assets" / "svg"
BODIES = {"male": "muscle-map.svg", "female": "muscle-map-female.svg"}
VIEWS = {"front": 90, "back": 310}  # the figure's middle in the drawing of 400 x 390
TOP, HEIGHT = 8, 356  # of the figure in the drawing
# The drawing is finer than the library: which drawn muscles belong to which name there. Every drawn one has a name, so none
# stays grey for good (the owner, 2026-12-29). The same as `app` in frontend/js/utils/muscles-list.js.
APP = {
    "neck": ("ne", "nk"), "traps": ("t1",), "middle back": ("t2", "t3"), "lats": ("la", "te"), "lower back": ("er",),
    "shoulders": ("da", "dm", "dp"), "chest": ("pc", "ps"), "serratus": ("se",), "biceps": ("bi", "br"),
    "triceps": ("tl", "tr"), "forearms": ("f1", "f2", "f3"), "abdominals": ("a",), "obliques": ("ob",), "glutes": ("gx",),
    "abductors": ("gm", "tf"), "adductors": ("ad",), "quadriceps": ("rf", "vl", "vm"), "hamstrings": ("bf", "st"),
    "calves": ("gl", "gc", "so"), "rotator cuff": ("in",), "hip flexors": ("ip", "sa"), "shins": ("ta", "pe"),
}
# The names stand between the two figures: each points at the half next to them. Heights keep two lines apart.
NAMED_IN_BACK = {"traps", "middle back", "rotator cuff", "lats", "lower back", "triceps", "glutes", "abductors", "hamstrings",
                 "calves"}
HEIGHTS = {"adductors": (196, 208), "quadriceps": (222, 246)}
THIN = 5  # px of the picture: a sliver at the edge of the body whose widest circle is smaller is left out


def serratus(numbers: np.ndarray, side_abs: int, own: int) -> np.ndarray:
    """From the front it is all but hidden. As on every flat chart its fingers are drawn at the side of the ribs, on the
    upper part of the side abs."""
    out = numbers.copy()
    middle = numbers.shape[1] // 2
    for right in (False, True):
        here = np.isin(numbers, [side_abs, own])
        here[:, slice(None, middle) if right else slice(middle, None)] = False
        rows = np.where(here.sum(1) > 12)[0]
        first, length = rows.min(), (rows.max() - rows.min()) * 0.42
        for y in range(first, int(first + length)):
            xs = np.where(here[y])[0]
            if not len(xs):
                continue
            t = (y - first) / length
            wide = (xs.max() - xs.min()) * 0.62 * (1 - t) ** 0.6 * (0.5 + 0.5 * abs(np.sin(t * np.pi * 3.5)))
            if right:
                edge = int(xs.max() - wide)
                out[y, edge:xs.max() + 1], out[y, max(0, edge - 8):edge] = own, 0
            else:
                edge = int(xs.min() + wide)
                out[y, xs.min():edge], out[y, edge:edge + 8] = own, 0
    return out


def number(tenths: int) -> str:
    text = f"{tenths / 10:g}"
    return text.replace("0.", ".", 1) if abs(tenths) < 10 else text


def outline(mask: np.ndarray, scale: float, left: float, top: float, thin: float = THIN) -> str:
    """The shape as one path in the drawing's units, tenths kept; slivers are dropped, holes stay holes (evenodd)."""
    soft = (cv2.GaussianBlur(mask, (0, 0), 1.6) > 127).astype("uint8")
    count, parts = cv2.connectedComponents(soft)
    deep = cv2.distanceTransform(soft, cv2.DIST_L2, 5)
    for part in range(1, count):
        if deep[parts == part].max() < thin:
            soft[parts == part] = 0
    found, _ = cv2.findContours(soft, cv2.RETR_CCOMP, cv2.CHAIN_APPROX_NONE)
    path = []
    for line in found:
        if cv2.contourArea(line) < 120:
            continue
        points = np.round((cv2.approxPolyDP(line, 1.1, True)[:, 0] * scale + [left, top]) * 10).astype(int)
        steps = " ".join(f"{number(x)} {number(y)}" for x, y in np.diff(points, axis=0))
        path.append(f"M{number(points[0][0])} {number(points[0][1])}l{steps}z")
    return "".join(path).replace(" -", "-")


def place(mask: np.ndarray, muscle: str, scale: float, left: float, top: float) -> list[int]:
    """The middle of the widest spot in the half next to the names."""
    here = mask.copy()
    middle = round(((VIEWS["back"] if muscle in NAMED_IN_BACK else VIEWS["front"]) - left) / scale)
    here[:, slice(middle, None) if muscle in NAMED_IN_BACK else slice(None, middle)] = 0
    here[0] = here[-1] = 0
    deep = cv2.distanceTransform(here, cv2.DIST_L2, 5)
    if muscle in HEIGHTS:
        low, high = (round((y - top) / scale) for y in HEIGHTS[muscle])
        deep[:low] = deep[high:] = 0
    y, x = np.unravel_index(deep.argmax(), deep.shape)
    assert deep.max() > 0, f"{muscle} is not to be seen"
    return [round(x * scale + left), round(y * scale + top)]


def build(folder: Path, body: str, values: dict[str, list[int]]) -> None:
    figure, places = "", {}
    muscles = dict.fromkeys(APP, "")
    for view, middle in VIEWS.items():
        solid = np.array(Image.open(folder / f"{body}-{view}.webp").convert("RGBA"))[:, :, 3] > 127
        numbers = np.array(Image.open(folder / f"{body}-{view}-ids.png"))
        assert numbers.shape == solid.shape, f"{body}-{view}-ids.png has another size than the figure"
        if view == "front":
            numbers = serratus(numbers, values["ob"][0], values["se"][0])
        ys, xs = np.where(solid)
        scale = HEIGHT / (ys.max() - ys.min())
        at = (scale, middle - (xs.min() + xs.max()) / 2 * scale, TOP - ys.min() * scale)

        def shape(keys: tuple[str, ...]) -> np.ndarray:
            return np.isin(numbers, [grey for key in keys for grey in values[key]]).astype("uint8") * 255  # noqa: B023

        figure += outline(solid.astype("uint8") * 255, *at)
        for muscle, keys in APP.items():
            mask = shape(keys)
            muscles[muscle] += outline(mask, *at)
            if (view == "back") == (muscle in NAMED_IN_BACK):
                places[muscle] = place(mask, muscle, *at)
    regions = "".join(f'<path data-muscle="{muscle}" d="{d}"/>\n' for muscle, d in muscles.items())
    svg = f"""<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 390" class="muscle-map__svg" fill-rule="evenodd" role="img" aria-label="Body map, front and back, with the worked muscles highlighted" data-places='{json.dumps(places, separators=(",", ":"))}'>
<!-- Written by scripts/build_muscle_map.py. Outlines: BodyParts3D, (c) The Database Center for Life Science, CC BY 4.0, adapted -->
<g class="muscle-map__body"><path d="{figure}"/></g>
<g class="muscle-map__regions">
{regions}</g>
<g class="muscle-map__labels"><text x="{VIEWS["front"]}" y="386" text-anchor="middle">Front</text><text x="{VIEWS["back"]}" y="386" text-anchor="middle">Back</text></g>
</svg>
"""
    (OUT / BODIES[body]).write_text(svg, encoding="utf-8")
    print(body, len(svg) // 1024, "KB", places)


if __name__ == "__main__":
    if len(sys.argv) != 2:
        sys.exit(__doc__)
    pictures = Path(sys.argv[1])
    greys = json.loads((pictures.parent / "muskeln.json").read_text(encoding="utf-8"))["ids_png"]
    for name in BODIES:
        build(pictures, name, greys)
