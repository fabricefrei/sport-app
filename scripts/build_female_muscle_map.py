"""Build the female body map from the male one (run by hand after changing muscle-map.svg).

    python3 scripts/build_female_muscle_map.py

Reads frontend/assets/svg/muscle-map.svg and writes muscle-map-female.svg: every point is moved sideways
by a smooth width profile over the height (narrower shoulders and waist, wider hips and thighs), and the
front chest region gets a rounder lower edge. The regions and their data-muscle names stay the same, so
js/components/muscle-map.js lights both maps the same way.
"""
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SRC = ROOT / "frontend" / "assets" / "svg" / "muscle-map.svg"
OUT = SRC.with_name("muscle-map-female.svg")

# height (y in one view) -> width factor around the centre line x = 100
PROFILE = [(0, 0.96), (50, 0.95), (66, 0.88), (90, 0.87), (112, 0.88), (140, 0.82), (160, 0.88), (184, 1.04),
           (204, 1.09), (236, 1.06), (270, 1.0), (390, 0.98)]
MALE_CHEST = "M99 72 C92 70 84 71 78 76 C70 84 67 94 69 102 C76 108 88 109 99 104 Z"
FEMALE_CHEST = "M98 77 C93 73 85 73 79 78 C72 85 69 95 71 103 C75 110 85 112 93 109 C96 108 98 106 98 103 Z"


def factor(y: float) -> float:
    for (y0, f0), (y1, f1) in zip(PROFILE, PROFILE[1:]):
        if y0 <= y <= y1:
            t = (y - y0) / (y1 - y0)
            t = t * t * (3 - 2 * t)  # smoothstep: no kinks in the outline
            return f0 + (f1 - f0) * t
    return PROFILE[-1][1]


ARM_FACTOR = 0.88  # arms move in with the shoulders and keep their shape (the hips must not push the hands out)


def smooth(t: float) -> float:
    t = min(1.0, max(0.0, t))
    return t * t * (3 - 2 * t)


def move(x: float, y: float) -> float:
    dx = x - 100
    arm = smooth((abs(dx) - 30) / 8) * smooth((y - 88) / 10)  # 0 on the trunk and legs, 1 on the arms
    return 100 + dx * ((1 - arm) * factor(y) + arm * ARM_FACTOR)


def warp_path(d: str) -> str:
    nums = re.findall(r"[A-Za-z]|-?\d+(?:\.\d+)?", d)
    out, pair = [], []
    for tok in nums:
        if tok.isalpha():
            out.append(tok)
            continue
        pair.append(float(tok))
        if len(pair) == 2:
            x, y = pair
            out.append(f"{move(x, y):.1f} {y:g}")
            pair = []
    return " ".join(out)


def main() -> None:
    svg = SRC.read_text(encoding="utf-8")
    svg = svg.replace(f'data-muscle="chest" d="{MALE_CHEST}"', f'data-muscle="chest" d="{FEMALE_CHEST}"')
    svg = re.sub(r' d="([^"]+)"', lambda m: f' d="{warp_path(m.group(1))}"', svg)
    svg = re.sub(r'<ellipse cx="100" cy="30" rx="17" ry="21"/>', '<ellipse cx="100" cy="31" rx="16" ry="20"/>', svg)
    svg = svg.replace("Body map, front and back", "Female body map, front and back")
    svg = svg.replace("<!-- Template, generated:", "<!-- Female template, built from muscle-map.svg by scripts/build_female_muscle_map.py. Male template:")
    OUT.write_text(svg, encoding="utf-8")
    print(f"wrote {OUT}")


if __name__ == "__main__":
    main()
