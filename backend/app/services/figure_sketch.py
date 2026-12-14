"""A plain sketch of a pose, so the coach can look at what it wrote before the pose is saved.

The real drawing is made in the browser (frontend/js/components/line-figure.js). This file repeats that
module's joint maths (spine, limbs, how a pose is placed on the floor, a bench or a bar, the camera) and draws
the result with simple shapes: the start picture on the left, the end picture on the right, the floor as a
line, the figure's right arm and leg dark, the left ones light. tests/test_figure_sketch.py compares the joint
positions with numbers taken from the JavaScript module; when the maths changes there, change it here too."""
from __future__ import annotations

import io
import math
from typing import Any

LEN = {"shin": 64, "thigh": 66, "torso": 84, "upperArm": 44, "forearm": 40}
HIP_Z, SHOULDER_Z = 10.5, 23
VIEWS = {"front": 54, "side": 30, "back": -54}
D = math.pi / 180
Vec = tuple[float, float, float]
Frame = list[Vec]  # [front, towards the head, right side]
ID: Frame = [(1, 0, 0), (0, -1, 0), (0, 0, 1)]
TORSO = [(-0.12, 15, 7, 10), (-0.04, 20, 10, 14), (0.06, 20.5, 11, 15.5), (0.2, 18.5, 11, 12.5), (0.36, 16.5, 11, 9.5),
         (0.52, 18.5, 12.5, 10.5), (0.68, 22, 15, 12.5), (0.8, 24.5, 15.5, 13), (0.9, 25, 12.5, 12.5),
         (0.97, 21, 8.5, 10.5), (1.04, 11, 4.5, 6.5)]
FOOT = [(-8, -7, 5), (-8, -7, -5), (24, -7, 4.5), (24, -7, -4.5), (27, -4, 3), (27, -4, -3), (22, -1, 4), (22, -1, -4),
        (10, 4, 5), (10, 4, -5), (0, 8, 5), (0, 8, -5), (-9, 2, 4.5), (-9, 2, -4.5)]


def add(a: Vec, b: Vec, k: float = 1) -> Vec:
    return (a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k)


def sub(a: Vec, b: Vec) -> Vec:
    return (a[0] - b[0], a[1] - b[1], a[2] - b[2])


def dot(a: Vec, b: Vec) -> float:
    return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]


def cross(a: Vec, b: Vec) -> Vec:
    return (a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0])


def unit(a: Vec) -> Vec:
    n = math.hypot(*a) or 1
    return (a[0] / n, a[1] / n, a[2] / n)


def _sign(v: float) -> int:
    return (v > 0) - (v < 0)


def rot(k: Vec, deg: float, v: Vec) -> Vec:
    c, s = math.cos(deg * D), math.sin(deg * D)
    return add(add((v[0] * c, v[1] * c, v[2] * c), cross(k, v), s), k, dot(k, v) * (1 - c))


def turn(m: Frame, axis: str, deg: float) -> Frame:
    if not deg:
        return m
    k = m["fur".index(axis)]
    return [rot(k, deg, v) for v in m]


def down(m: Frame) -> Vec:
    return (-m[1][0], -m[1][1], -m[1][2])


def _joint(p: dict, name: str, side: str) -> dict:
    return {**(p.get(f"{name}s") or {}), **(p.get(f"{side}_{name}") or {})}


class Spine:
    N = 60

    def __init__(self, p: dict) -> None:
        self.sp, pe = p.get("spine") or {}, p.get("pelvis") or {}
        self.base = turn(turn(turn(ID, "r", pe.get("pitch", 0)), "u", pe.get("turn", 0)), "f", -pe.get("lean", 0))
        self.pts: list[Vec] = []
        pos: Vec = (0, 0, 0)
        for i in range(self.N + 1):
            self.pts.append(pos)
            pos = add(pos, self.frame_at(i / self.N + 0.5 / self.N)[1], LEN["torso"] / self.N)

    def frame_at(self, t: float) -> Frame:
        k = min(1.0, max(0.0, (t - 0.14) / 0.6))
        s = k * k * (3 - 2 * k)
        sp = self.sp
        return turn(turn(turn(self.base, "r", sp.get("bend", 0) * s), "f", -sp.get("side", 0) * s), "u",
                    sp.get("twist", 0) * s)

    def centre(self, t: float) -> Vec:
        if t <= 0:
            return add((0, 0, 0), self.base[1], LEN["torso"] * t)
        if t >= 1:
            return add(self.pts[self.N], self.frame_at(1)[1], LEN["torso"] * (t - 1))
        x = t * self.N
        i = int(x)
        return add(self.pts[i], sub(self.pts[min(self.N, i + 1)], self.pts[i]), x - i)


def skeleton(p: dict) -> dict[str, Any]:
    sp = Spine(p)
    pelvis, chest = sp.base, sp.frame_at(1)
    n = p.get("neck") or {}
    neck = turn(turn(turn(chest, "r", n.get("bend", 0)), "f", -n.get("side", 0)), "u", n.get("twist", 0))
    top = sp.centre(1)
    neck_end = add(top, neck[1], 10)
    sk: dict[str, Any] = {"sp": sp, "pelvis": pelvis, "chest": chest, "shoulderTop": top, "neckEnd": neck_end,
                          "head": add(neck_end, neck[1], 12), "sides": {}}
    for side, s in (("right", 1), ("left", -1)):
        h, k, a = _joint(p, "hip", side), _joint(p, "knee", side), _joint(p, "ankle", side)
        sh, e = _joint(p, "shoulder", side), _joint(p, "elbow", side)
        thigh = turn(turn(turn(pelvis, "r", -(h.get("flex") or 0)), "f", s * (h.get("out") or 0)), "u",
                     s * (h.get("turn") or 0))
        hip = add((0, 0, 0), pelvis[2], s * HIP_Z)
        knee = add(hip, down(thigh), LEN["thigh"])
        shin = turn(thigh, "r", k.get("flex") or 0)
        ankle = add(knee, down(shin), LEN["shin"])
        foot = turn(shin, "r", -(a.get("flex") or 0))
        if a.get("flat"):  # sole parallel to the floor
            f = unit((shin[0][0], 0, shin[0][2]))
            if math.hypot(shin[0][0], shin[0][2]) < 0.2:
                sg = _sign(shin[0][1]) or 1
                f = unit((-shin[1][0] * sg, 0, -shin[1][2]))
            c = cross((0, -1, 0), f)
            r = unit((-c[0], -c[1], -c[2]))
            if dot(r, shin[2]) < 0:
                r = (-r[0], -r[1], -r[2])
            foot = [f, (0, -1, 0), r]
        arm = turn(turn(turn(chest, "r", -(sh.get("flex") or 0)), "f", s * (sh.get("out") or 0)), "u",
                   s * (sh.get("turn") or 0))
        shoulder = add(sp.centre(1 - 7 / LEN["torso"]), chest[2], s * SHOULDER_Z)
        elbow = add(shoulder, down(arm), LEN["upperArm"])
        fore = turn(arm, "r", -(e.get("flex") or 0))
        hand = add(elbow, down(fore), LEN["forearm"])
        sk["sides"][side] = {"hip": hip, "knee": knee, "ankle": ankle, "shoulder": shoulder, "elbow": elbow,
                             "hand": hand, "footF": foot, "foreF": fore}
    return sk


def section_point(sk: dict, sec: tuple, a: float) -> Vec:
    t, w, df, db = sec
    m, c, s = sk["sp"].frame_at(t), math.cos(a), math.sin(a)
    return add(add(sk["sp"].centre(t), m[0], c * (df if c >= 0 else db)), m[2], s * w)


def foot_points(j: dict) -> list[Vec]:
    return [add(add(add(j["ankle"], j["footF"][0], t * 0.95), j["footF"][1], h), j["footF"][2], w * 1.05)
            for t, h, w in FOOT]


def surface(sk: dict) -> dict[str, list[Vec]]:
    out: dict[str, list[Vec]] = {k: [] for k in ("feet", "knees", "hands", "hips", "back", "upper_back", "head", "other")}

    def ball(c: Vec, r: float) -> list[Vec]:
        return [add(c, (0, r, 0)), add(c, (0, -r, 0))]

    for side, j in sk["sides"].items():
        feet = foot_points(j)
        out["feet"] += feet
        out[f"{side}_foot"] = feet
        out["knees"] += ball(j["knee"], 11)
        out[f"{side}_knee"] = ball(j["knee"], 11)
        out["hands"] += ball(j["hand"], 5.5)
        out["other"] += ball(j["elbow"], 7) + ball(j["shoulder"], 10)
    for sec in TORSO:
        key = "hips" if sec[0] <= 0.2 else "upper_back" if 0.6 <= sec[0] <= 0.92 else "back"
        out[key] += [section_point(sk, sec, k / 12 * math.pi * 2) for k in range(12)]
    out["head"] += [add(sk["head"], (0, 14, 0)), add(sk["head"], (0, -14, 0))]
    return out


def lowest(pts: list[Vec]) -> float:
    return max(p[1] for p in pts)


def centre_of(pts: list[Vec]) -> Vec:
    n = len(pts)
    return (sum(p[0] for p in pts) / n, sum(p[1] for p in pts) / n, sum(p[2] for p in pts) / n)


def place(rig: dict, pose: dict) -> dict[str, Any]:
    """The pose on its surface: the tipped pose, where to move it, and how far the `settle` part is off the floor."""
    rest = pose.get("rest") or {"on": "floor"}

    def solve(delta: float) -> dict[str, Any]:
        pelvis = {**(pose.get("pelvis") or {})}
        pelvis["pitch"] = pelvis.get("pitch", 0) + delta
        p = {**pose, "pelvis": pelvis}
        sk = skeleton(p)
        sf = surface(sk)
        if rest.get("part"):
            at = centre_of(sf["hands"])[1] if rest["part"] == "hands" else lowest(sf[rest["part"]])
            dy = -(rest.get("height") or 0) - at
        else:
            dy = -lowest([q for pts in sf.values() for q in pts])
        return {"pose": p, "sk": sk, "sf": sf, "dy": dy,
                "gap": lowest(sf[rest["settle"]]) + dy if rest.get("settle") else 0}

    best = solve(0)
    if rest.get("settle"):
        prev, found = None, None
        for d in range(-40, 41, 2):
            g = solve(d)["gap"]
            if prev and _sign(prev[1]) != _sign(g) and (found is None or abs(d) < abs(found[0])):
                found = (prev[0], d)
            prev = (d, g)
        if found:
            a, b = float(found[0]), float(found[1])
            for _ in range(20):
                m = (a + b) / 2
                if _sign(solve(m)["gap"]) == _sign(solve(a)["gap"]):
                    a = m
                else:
                    b = m
            best = solve((a + b) / 2)
    fixed = centre_of(best["sf"][rig.get("fixed") or "feet"])
    best["offset"] = (-fixed[0], best["dy"], -fixed[2])
    return best


def joints(rig: dict, which: str) -> dict[str, list[float]]:
    """Where the joints of the `start` or `end` pose are once it is placed (for the test against the JS module)."""
    pl = place(rig, rig[which])
    sk, off = pl["sk"], pl["offset"]
    out = {"head": add(sk["head"], off), "shoulderTop": add(sk["shoulderTop"], off)}
    for side, j in sk["sides"].items():
        for name in ("hip", "knee", "ankle", "shoulder", "elbow", "hand"):
            out[f"{side}_{name}"] = add(j[name], off)
    return {k: [round(x, 2) for x in v] for k, v in out.items()}


# ---------- the sketch ----------
def _hull(points: list[tuple[float, float]]) -> list[tuple[float, float]]:
    pts = sorted(set(points))
    if len(pts) < 3:
        return pts

    def cr(o, a, b):
        return (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0])

    lower: list = []
    upper: list = []
    for p in pts:
        while len(lower) >= 2 and cr(lower[-2], lower[-1], p) <= 0:
            lower.pop()
        lower.append(p)
    for p in reversed(pts):
        while len(upper) >= 2 and cr(upper[-2], upper[-1], p) <= 0:
            upper.pop()
        upper.append(p)
    return lower[:-1] + upper[:-1]


INK, DARK, LIGHT, BODY, GEAR, FLOOR = (30, 30, 30), (45, 70, 120), (150, 185, 225), (225, 225, 225), (120, 120, 120), (170, 170, 170)


def _shapes(rig: dict, pl: dict, bench_x: dict[int, float]) -> list[tuple[float, str, list[Vec], Any, float]]:
    """What to draw for one pose, in space: (depth key, kind, points, colour, width)."""
    sk, off = pl["sk"], pl["offset"]
    mv = lambda p: add(p, off)  # noqa: E731
    out: list[tuple[float, str, list[Vec], Any, float]] = []
    rings = [[mv(section_point(sk, sec, k / 16 * math.pi * 2)) for k in range(16)] for sec in TORSO]
    for a, b in zip(rings, rings[1:]):
        out.append((0, "hull", a + b, BODY, 0))
    out.append((0, "line", [mv(sk["shoulderTop"]), mv(sk["neckEnd"])], BODY, 13))
    out.append((0, "dot", [mv(sk["head"])], BODY, 13.5))
    for side, colour in (("right", DARK), ("left", LIGHT)):
        j = sk["sides"][side]
        for a, b, w in (("hip", "knee", 21), ("knee", "ankle", 14), ("shoulder", "elbow", 15), ("elbow", "hand", 11)):
            out.append((0, "line", [mv(j[a]), mv(j[b])], colour, w))
        out.append((0, "dot", [mv(j["hand"])], colour, 6.5))
        out.append((0, "hull", [mv(q) for q in foot_points(j)], colour, 0))
    hands = [mv(sk["sides"]["right"]["hand"]), mv(sk["sides"]["left"]["hand"])]
    mid = add(hands[0], sub(hands[1], hands[0]), 0.5)
    for i, eq in enumerate(rig.get("equipment") or []):
        kind = eq["type"]
        if kind == "mat":
            out.append((-1e6, "hull", [(x, y, z) for x in (eq["from"], eq["to"]) for y in (-1.5, 0) for z in (-30, 30)], FLOOR, 0))
        elif kind == "bench":
            x, h = bench_x.get(i, eq.get("x") or 0), eq["height"]
            xs, zs = ((x - 15, x + 15), (-62, 62)) if eq.get("across") else ((x - 60, x + 60), (-15, 15))
            out.append((-1e5, "hull", [(a, y, z) for a in xs for y in (-h, -h + 9) for z in zs], GEAR, 0))
            for a in xs:
                for z in zs:
                    out.append((-1e5 - 1, "line", [(a, -h + 9, z), (a, 0, z)], GEAR, 3))
        elif kind == "pullup_bar":
            out.append((1e5, "line", [add(mid, (0, -3, -70)), add(mid, (0, -3, 70))], GEAR, 5))
        elif kind == "dumbbell":
            for side in ("right", "left"):
                j = sk["sides"][side]
                ax = sk["chest"][2] if eq.get("axis") == "side" else j["foreF"][0]
                c = mv(j["hand"])
                out.append((1e5, "line", [add(c, ax, -11), add(c, ax, 11)], GEAR, 9))
        elif kind == "barbell":
            if eq.get("on") == "shoulders":
                c, ax = mv(add(add(sk["shoulderTop"], sk["chest"][0], -9), sk["chest"][1], -1)), sk["chest"][2]
            elif eq.get("on") == "hips":
                m = sk["sp"].frame_at(0.1)
                c, ax = mv(add(sk["sp"].centre(0.1), m[0], 15)), m[2]
            else:
                c, ax = mid, unit(sub(hands[0], hands[1]))
            r = eq.get("plate") or 22
            out.append((1e5, "line", [add(c, ax, -66), add(c, ax, 66)], GEAR, 4))
            u = unit(cross(ax, (1, 0, 0) if abs(ax[1]) > 0.9 else (0, 1, 0)))
            v = cross(ax, u)
            for s in (-52, 52):
                q = add(c, ax, s)
                ring = [add(add(q, u, math.cos(t / 20 * math.tau) * r), v, math.sin(t / 20 * math.tau) * r) for t in range(20)]
                out.append((1e5 + 1, "ring", ring, GEAR, 3))
    return out


def sketch(rig: dict, width: int = 1000, height: int = 500) -> bytes:
    """Start (left) and end (right) of a checked rig as one PNG."""
    from PIL import Image, ImageDraw

    yaw = VIEWS.get(rig.get("view") or "front", VIEWS["front"])
    c, s, cp, sn = math.cos(yaw * D), math.sin(yaw * D), math.cos(9 * D), math.sin(9 * D)

    def project(p: Vec) -> tuple[float, float]:
        return (p[0] * c - p[2] * s, p[1] * cp + (p[0] * s + p[2] * c) * sn)

    def depth(p: Vec) -> float:
        return (p[0] * s + p[2] * c) * cp - p[1] * sn

    placed = [place(rig, rig["start"]), place(rig, rig["end"])]
    bench_x: dict[int, float] = {}
    for i, eq in enumerate(rig.get("equipment") or []):  # a bench stands where its part is in the end pose
        if eq.get("under"):
            pts = [add(p, placed[1]["offset"]) for p in placed[1]["sf"][eq["under"]]]
            low = lowest(pts)
            bench_x[i] = centre_of([p for p in pts if p[1] > low - 3])[0]
    frames = [_shapes(rig, pl, bench_x) for pl in placed]
    flat = [project(p) for shapes in frames for sh in shapes for p in sh[2]]
    pad = 26
    x0, x1 = min(p[0] for p in flat) - pad, max(p[0] for p in flat) + pad
    y0, y1 = min(p[1] for p in flat) - pad, max(max(p[1] for p in flat), 0) + pad
    ss = 2  # drawn twice the size, then reduced: smoother lines
    pw, ph = width // 2 * ss, height * ss
    scale = min(pw / (x1 - x0), (ph - 40 * ss) / (y1 - y0))
    img = Image.new("RGB", (pw * 2, ph), (255, 255, 255))
    pen = ImageDraw.Draw(img)
    for n, shapes in enumerate(frames):
        ox = n * pw + pw / 2 - (x0 + x1) / 2 * scale
        oy = 40 * ss + (ph - 40 * ss) / 2 - (y0 + y1) / 2 * scale

        def px(p: Vec) -> tuple[float, float]:
            q = project(p)
            return (ox + q[0] * scale, oy + q[1] * scale)

        fy = px((0, 0, 0))[1]
        pen.line([(n * pw + 10 * ss, fy), ((n + 1) * pw - 10 * ss, fy)], fill=FLOOR, width=2 * ss)
        keyed = sorted(shapes, key=lambda sh: (sh[0] + sum(depth(p) for p in sh[2]) / len(sh[2])))
        for _, kind, pts, colour, w in keyed:
            xy = [px(p) for p in pts]
            if kind == "hull":
                poly = _hull(xy)
                if len(poly) >= 3:
                    pen.polygon(poly, fill=colour, outline=INK, width=ss)
            elif kind == "ring":
                pen.polygon(xy, outline=colour, width=max(1, int(w * scale / 3)))
            elif kind == "dot":
                r = w * scale
                pen.ellipse([xy[0][0] - r, xy[0][1] - r, xy[0][0] + r, xy[0][1] + r], fill=colour, outline=INK, width=ss)
            else:
                r = w * scale / 2
                pen.line(xy, fill=colour, width=max(1, int(w * scale)))
                for q in xy:
                    pen.ellipse([q[0] - r, q[1] - r, q[0] + r, q[1] + r], fill=colour)
        pen.text((n * pw + 14 * ss, 8 * ss), ("START", "END")[n], fill=INK, font_size=18 * ss)
    pen.line([(pw, 0), (pw, ph)], fill=FLOOR, width=ss)
    img = img.resize((pw * 2 // ss, ph // ss), Image.LANCZOS)
    buf = io.BytesIO()
    img.save(buf, "PNG", optimize=True)
    return buf.getvalue()
