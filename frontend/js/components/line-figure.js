// The coach's exercise drawing: a jointed 3D figure, posed by joint angles and drawn as black line art
// in the Everkinetic manner (one outline around the whole body, few inner strokes, a slightly uneven
// line). An exercise stores only data (`rig`, checked by backend/app/schemas/rig.py):
//   view       'front' (three-quarter front) | 'side' | 'back' (three-quarter back)
//   fixed      the part that stays where it is between the two pictures: feet | hands | hips |
//              upper_back | knees | left_foot | right_foot
//   equipment  [{ type: mat | bench | barbell | dumbbell | pullup_bar, … }]
//   start, end two poses. Angles in degrees; a joint that is left out stays straight.
//              pelvis { pitch (forward +, lying on the back −90), turn, lean }
//              spine  { bend (forward +), side, twist }     neck { bend, side, twist }
//              hips | left_hip | right_hip { flex, out, turn }   knees { flex }   ankles { flex | flat }
//              shoulders | left_shoulder | … { flex, out, turn }  elbows { flex }
//              rest   { on: 'floor' } (lowest point on the floor) or { part, height, settle }:
//                     that part lies at that height (a bench, a bar in the hands) and the body is
//                     tipped until the `settle` part touches the floor.
// The body is male or female (opts.body); the poses are the same for both.

const LEN = { shin: 64, thigh: 66, torso: 84, upperArm: 44, forearm: 40 };
let HIP_Z = 10.5, SHOULDER_Z = 23;
const VIEWS = { front: 54, side: 30, back: -54 };
const D = Math.PI / 180;

// ---------- vectors and frames ----------
const add = (a, b, k = 1) => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (a) => { const l = Math.hypot(...a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
const lerp = (a, b, t) => a + (b - a) * t;
const f1 = (v) => v.toFixed(1);
// A frame is [f, u, r]: where the part's front, its "towards the head" and its right side point.
const ID = [[1, 0, 0], [0, -1, 0], [0, 0, 1]];
const AX = { f: [1, 0, 0], u: [0, -1, 0], r: [0, 0, 1] };
function rotVec(k, deg, v) {
  const c = Math.cos(deg * D), s = Math.sin(deg * D);
  return add(add([v[0] * c, v[1] * c, v[2] * c], cross(k, v), s), k, dot(k, v) * (1 - c));
}
const toWorld = (M, v) => add(add([M[0][0] * v[0], M[0][1] * v[0], M[0][2] * v[0]], M[1], -v[1]), M[2], v[2]);
// rotate frame M about one of its own axes
const turn = (M, axis, deg) => {
  if (!deg) return M;
  const k = axis === 'f' ? M[0] : axis === 'u' ? M[1] : M[2];
  return M.map((v) => rotVec(k, deg, v));
};
const down = (M) => [-M[1][0], -M[1][1], -M[1][2]];

// ---------- pose: joint angles → joints in space ----------
const J = (p, name, side) => ({ ...(p[`${name}s`] ?? {}), ...(p[`${side}_${name}`] ?? {}) });

function spine(p) {
  // frames and centres along the torso, t = 0 hip … 1 shoulder top; the bend sits in the waist
  const sp = p.spine ?? {}, pe = p.pelvis ?? {};
  let base = turn(turn(turn(ID, 'r', pe.pitch ?? 0), 'u', pe.turn ?? 0), 'f', -(pe.lean ?? 0));
  const frameAt = (t) => {
    const k = Math.min(1, Math.max(0, (t - 0.14) / 0.6));
    const s = k * k * (3 - 2 * k);
    return turn(turn(turn(base, 'r', (sp.bend ?? 0) * s), 'f', -(sp.side ?? 0) * s), 'u', (sp.twist ?? 0) * s);
  };
  const pts = []; let pos = [0, 0, 0];
  const N = 60;
  for (let i = 0; i <= N; i += 1) { const t = i / N; pts.push(pos); pos = add(pos, frameAt(t + 0.5 / N)[1], LEN.torso / N); }
  const centre = (t) => {
    if (t <= 0) return add([0, 0, 0], base[1], LEN.torso * t);
    if (t >= 1) return add(pts[N], frameAt(1)[1], LEN.torso * (t - 1));
    const x = t * N, i = Math.floor(x);
    return add(pts[i], sub(pts[Math.min(N, i + 1)], pts[i]), x - i);
  };
  return { base, frameAt, centre };
}

function skeleton(p) {
  const sp = spine(p);
  const pelvis = sp.base, chest = sp.frameAt(1);
  const sk = { sp, pelvis, chest, sides: {} };
  const n = p.neck ?? {};
  sk.neckFrame = turn(turn(turn(chest, 'r', n.bend ?? 0), 'f', -(n.side ?? 0)), 'u', n.twist ?? 0);
  sk.shoulderTop = sp.centre(1);
  sk.neckEnd = add(sk.shoulderTop, sk.neckFrame[1], 10);
  sk.head = add(sk.neckEnd, sk.neckFrame[1], 12);
  [['right', 1], ['left', -1]].forEach(([side, s]) => {
    const h = J(p, 'hip', side), k = J(p, 'knee', side), a = J(p, 'ankle', side);
    const sh = J(p, 'shoulder', side), e = J(p, 'elbow', side);
    const thighF = turn(turn(turn(pelvis, 'r', -(h.flex ?? 0)), 'f', s * (h.out ?? 0)), 'u', s * (h.turn ?? 0));
    const hip = add([0, 0, 0], pelvis[2], s * HIP_Z);
    const knee = add(hip, down(thighF), LEN.thigh);
    const shinF = turn(thighF, 'r', k.flex ?? 0);
    const ankle = add(knee, down(shinF), LEN.shin);
    let footF = turn(shinF, 'r', -(a.flex ?? 0));
    if (a.flat) { // sole parallel to the floor
      let f = unit([shinF[0][0], 0, shinF[0][2]]);
      if (Math.hypot(shinF[0][0], shinF[0][2]) < 0.2) f = unit([-shinF[1][0] * Math.sign(shinF[0][1] || 1), 0, -shinF[1][2]]);
      footF = [f, [0, -1, 0], unit(cross([0, -1, 0], f).map((v) => -v))];
      if (dot(footF[2], shinF[2]) < 0) footF[2] = footF[2].map((v) => -v);
    }
    const armF = turn(turn(turn(chest, 'r', -(sh.flex ?? 0)), 'f', s * (sh.out ?? 0)), 'u', s * (sh.turn ?? 0));
    const shoulder = add(sp.centre(1 - 7 / LEN.torso), chest[2], s * SHOULDER_Z);
    const elbow = add(shoulder, down(armF), LEN.upperArm);
    const foreF = turn(armF, 'r', -(e.flex ?? 0));
    const hand = add(elbow, down(foreF), LEN.forearm);
    sk.sides[side] = { s, hip, knee, ankle, shoulder, elbow, hand, thighF, shinF, footF, armF, foreF };
  });
  return sk;
}

// Torso cross-sections: [t, half-width, depth to the front, depth to the back]
const TORSO_M = [
  [-0.12, 15, 7, 10], [-0.04, 20, 10, 14], [0.06, 20.5, 11, 15.5], [0.2, 18.5, 11, 12.5], [0.36, 16.5, 11, 9.5],
  [0.52, 18.5, 12.5, 10.5], [0.68, 22, 15, 12.5], [0.8, 24.5, 15.5, 13], [0.9, 25, 12.5, 12.5], [0.97, 21, 8.5, 10.5], [1.04, 11, 4.5, 6.5],
];
const TORSO_F = [
  [-0.12, 15, 7, 10], [-0.04, 21, 10, 14.5], [0.06, 22, 11, 16], [0.2, 19.5, 10.5, 12.5], [0.36, 15.5, 9.5, 8.5],
  [0.52, 15.5, 10.5, 9], [0.68, 17.5, 14.5, 10.5], [0.8, 19, 13.5, 11], [0.9, 19.5, 10.5, 10.5], [0.97, 16.5, 7, 9], [1.04, 8.5, 3.5, 5.5],
];
// The body can be switched; the poses stay the same.
const MALE_LIMB = { thigh: 1.12, shin: 1.12, upperArm: 1.22, forearm: 1.2, neck: 1.2 };
let TORSO = TORSO_M, LIMB = MALE_LIMB, FEMALE = false;
function setBody(kind) {
  FEMALE = kind === 'female';
  TORSO = FEMALE ? TORSO_F : TORSO_M;
  LIMB = FEMALE ? { thigh: 0.94, shin: 0.88, upperArm: 0.78, forearm: 0.8, neck: 0.82 } : MALE_LIMB;
  HIP_Z = FEMALE ? 11.5 : 10.5; SHOULDER_Z = FEMALE ? 18 : 23;
}
const FOOT = [[-8, -7, 5], [-8, -7, -5], [24, -7, 4.5], [24, -7, -4.5], [27, -4, 3], [27, -4, -3], [22, -1, 4], [22, -1, -4],
  [10, 4, 5], [10, 4, -5], [0, 8, 5], [0, 8, -5], [-9, 2, 4.5], [-9, 2, -4.5]];
const sectionPoint = (sk, [t, w, df, db], a) => {
  const M = sk.sp.frameAt(t), c = Math.cos(a), s = Math.sin(a);
  return add(add(sk.sp.centre(t), M[0], c * (c >= 0 ? df : db)), M[2], s * w);
};
const footPoint = (j, [t, h, w]) => add(add(add(j.ankle, j.footF[0], t * 0.95), j.footF[1], h), j.footF[2], w * 1.05);

// Points on the body surface, by part: used to stand the figure on the floor, a bench or a bar.
function surface(sk) {
  const out = { feet: [], knees: [], hands: [], hips: [], back: [], upper_back: [], head: [], other: [] };
  Object.entries(sk.sides).forEach(([side, j]) => {
    const feet = FOOT.map((q) => footPoint(j, q));
    out.feet.push(...feet); out[`${side}_foot`] = feet;
    const ball = (c, r) => [add(c, [0, r, 0]), add(c, [0, -r, 0])];
    out.knees.push(...ball(j.knee, 11)); out[`${side}_knee`] = ball(j.knee, 11);
    out.hands.push(...ball(j.hand, 5.5));
    out.other.push(...ball(j.elbow, 7), ...ball(j.shoulder, 10));
  });
  TORSO.forEach((sec) => {
    for (let k = 0; k < 12; k += 1) {
      const p = sectionPoint(sk, sec, (k / 12) * Math.PI * 2);
      (sec[0] <= 0.2 ? out.hips : sec[0] >= 0.6 && sec[0] <= 0.92 ? out.upper_back : out.back).push(p);
    }
  });
  out.head.push(add(sk.head, [0, 14, 0]), add(sk.head, [0, -14, 0]));
  return out;
}
const lowest = (pts) => Math.max(...pts.map((p) => p[1]));
const centreOf = (pts) => pts.reduce((a, p) => add(a, p, 1 / pts.length), [0, 0, 0]);

// Places a pose: the resting part goes onto its surface, an optional second contact is met by
// tipping the whole body, and the fixed part sits at x = z = 0 so start and end line up.
function place(rig, pose) {
  const rest = pose.rest ?? { on: 'floor' };
  const solveAt = (delta) => {
    const p = { ...pose, pelvis: { ...(pose.pelvis ?? {}), pitch: (pose.pelvis?.pitch ?? 0) + delta } };
    const sk = skeleton(p), sf = surface(sk);
    const all = Object.values(sf).flat();
    const dy = rest.part ? -(rest.height ?? 0) - (rest.part === 'hands' ? centreOf(sf.hands)[1] : lowest(sf[rest.part])) : -lowest(all);
    return { p, sk, sf, dy, gap: rest.settle ? lowest(sf[rest.settle]) + dy : 0 };
  };
  let best = solveAt(0);
  if (rest.settle) {
    let lo = -40, hi = 40, prev = null, found = null;
    for (let d = lo; d <= hi; d += 2) {
      const g = solveAt(d).gap;
      if (prev && Math.sign(prev.g) !== Math.sign(g) && (!found || Math.abs(d) < Math.abs(found[0]))) found = [prev.d, d];
      prev = { d, g };
    }
    if (found) {
      let [a, b] = found;
      for (let i = 0; i < 20; i += 1) { const m = (a + b) / 2; if (Math.sign(solveAt(m).gap) === Math.sign(solveAt(a).gap)) a = m; else b = m; }
      best = solveAt((a + b) / 2);
    }
  }
  const fixed = centreOf(best.sf[rig.fixed ?? 'feet']);
  return { pose: best.p, offset: [-fixed[0], best.dy, -fixed[2]], gap: best.gap };
}

// ---------- drawing ----------
function camera(view) {
  const yaw = VIEWS[view] ?? VIEWS.front, pitch = 9;
  const C = Math.cos(yaw * D), S = Math.sin(yaw * D), CP = Math.cos(pitch * D), SP = Math.sin(pitch * D);
  const dep = (p) => p[0] * S + p[2] * C;
  return {
    project: (p) => ({ x: p[0] * C - p[2] * S, y: p[1] * CP + dep(p) * SP }),
    depth: (p) => dep(p) * CP - p[1] * SP,
    toViewer: [S * CP, -SP, C * CP],
  };
}

function smoothClosed(pts) {
  const n = pts.length;
  let d = `M${f1(pts[0].x)} ${f1(pts[0].y)}`;
  for (let i = 0; i < n; i += 1) {
    const p0 = pts[(i - 1 + n) % n], p1 = pts[i], p2 = pts[(i + 1) % n], p3 = pts[(i + 2) % n];
    d += ` C${f1(p1.x + (p2.x - p0.x) / 6)} ${f1(p1.y + (p2.y - p0.y) / 6)} ${f1(p2.x - (p3.x - p1.x) / 6)} ${f1(p2.y - (p3.y - p1.y) / 6)} ${f1(p2.x)} ${f1(p2.y)}`;
  }
  return `${d} Z`;
}
function smoothOpen(pts) {
  if (pts.length < 2) return '';
  let d = `M${f1(pts[0].x)} ${f1(pts[0].y)}`;
  for (let i = 0; i < pts.length - 1; i += 1) {
    const p0 = pts[Math.max(0, i - 1)], p1 = pts[i], p2 = pts[i + 1], p3 = pts[Math.min(pts.length - 1, i + 2)];
    d += ` C${f1(p1.x + (p2.x - p0.x) / 6)} ${f1(p1.y + (p2.y - p0.y) / 6)} ${f1(p2.x - (p3.x - p1.x) / 6)} ${f1(p2.y - (p3.y - p1.y) / 6)} ${f1(p2.x)} ${f1(p2.y)}`;
  }
  return d;
}
function hull(points) {
  const pts = points.slice().sort((a, b) => a.x - b.x || a.y - b.y);
  const cr = (o, a, b) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
  const lower = [], upper = [];
  pts.forEach((p) => { while (lower.length >= 2 && cr(lower.at(-2), lower.at(-1), p) <= 0) lower.pop(); lower.push(p); });
  pts.slice().reverse().forEach((p) => { while (upper.length >= 2 && cr(upper.at(-2), upper.at(-1), p) <= 0) upper.pop(); upper.push(p); });
  return [...lower.slice(0, -1), ...upper.slice(0, -1)];
}
const polyPath = (pts) => `M${pts.map((p) => `${f1(p.x)} ${f1(p.y)}`).join(' L')} Z`;

// Muscular limb outlines: [t from the first joint, half-width on the front, on the back]
const PROFILE = {
  thigh: [[0, 7.5, 7.5], [0.14, 9, 8.5], [0.42, 12.5, 10.5], [0.72, 13.5, 12.5], [1, 12.5, 14]],
  shin: [[0, 4.5, 5], [0.3, 5, 6.5], [0.6, 6, 10], [0.84, 6.5, 8.5], [1, 7.5, 7.5]],
  upperArm: [[0, 10, 10], [0.18, 10.5, 9.5], [0.5, 8.5, 8.5], [0.84, 6.5, 6.5], [1, 6, 6]],
  forearm: [[0, 6, 6.5], [0.25, 7.5, 7], [0.6, 5.5, 5], [1, 4.2, 4.2]],
  neck: [[0, 7.5, 7.5], [1, 6.5, 6.5]],
};
// few inner strokes, as in Everkinetic: one per muscle group at most
const LIMB_LINES = {
  thigh: [[[0.24, 1.5], [0.5, 3], [0.74, 3.5]]],
  shin: [[[0.42, -2], [0.62, -4], [0.8, -3]]],
  upperArm: [[[0.06, -7], [0.2, -1], [0.28, 6]]],
  forearm: [],
};

let clipCount = 0;
function draw(rig, pose, offset, view) {
  const cam = camera(view);
  const sk = skeleton(pose);
  const mv = (p) => add(p, offset);
  const P = (p) => cam.project(mv(p));
  const Pd = (v) => cam.project(v); // direction only
  const items = []; // { key, svg }
  const pts = []; // for the view box
  // outlines get a second, shifted stroke: lines grow heavier on the lower right, like a brush
  const path = (cls, d) => (d ? `${/lf-part|lf-eq/.test(cls) ? `<path class="lf-brush" d="${d}" transform="translate(0.45 0.6)"/>` : ''}<path class="${cls}" d="${d}"/>` : '');
  const push = (key, ...svgs) => items.push({ key, svg: svgs.join('') });
  const depthOf = (...ps) => ps.reduce((a, p) => a + cam.depth(mv(p)), 0) / ps.length;

  function limb(a3, b3, seg, front3, from = 0, to = 1, extra = 0) {
    const a = P(a3), b = P(b3);
    pts.push(a, b);
    const L = Math.hypot(b.x - a.x, b.y - a.y) || 0.001;
    const u = { x: (b.x - a.x) / L, y: (b.y - a.y) / L }, n = { x: -u.y, y: u.x };
    const fs = Pd(front3);
    const w = Math.max(-1, Math.min(1, fs.x * n.x + fs.y * n.y)); // how far the front faces the +n side
    const at = (t, across) => ({ x: a.x + u.x * L * t + n.x * across, y: a.y + u.y * L * t + n.y * across });
    const prof = PROFILE[seg];
    const half = (t, k) => {
      let v = prof.at(-1)[k];
      for (let i = 1; i < prof.length; i += 1) {
        if (t <= prof[i][0]) { v = lerp(prof[i - 1][k], prof[i][k], (t - prof[i - 1][0]) / (prof[i][0] - prof[i - 1][0])); break; }
      }
      return v * LIMB[seg];
    };
    const side = (t, sgn) => { const fr = half(t, 1), bk = half(t, 2); return (fr + bk) / 2 + sgn * w * (fr - bk) / 2 + extra; };
    const ts = [from, ...prof.map((q) => q[0]).filter((t) => t > from && t < to), to];
    const capA = from === 0 ? side(0, 0) / L : 0, capB = to === 1 ? side(1, 0) / L : 0;
    const outline = smoothClosed([
      ...ts.map((t) => at(t, side(t, 1))), at(to + capB * 0.9, 0),
      ...ts.slice().reverse().map((t) => at(t, -side(t, -1))), at(from - capA * 0.9, 0),
    ]);
    const lines = L < 16 || Math.abs(w) < 0.25 ? '' : (LIMB_LINES[seg] ?? []).map((ln) => smoothOpen(ln.map(([t, ac]) => at(t, ac * w)))).join(' ');
    const cross = (t, over = 1.2) => smoothOpen([at(t, side(t, 1) + over), at(t + 0.015, 0), at(t, -side(t, -1) - over)]);
    return { outline, lines, cross };
  }
  const part = (o) => path('lf-part', o.outline) + path('lf-line', o.lines);
  const patch = (dA, dB) => { clipCount += 1; return `<clipPath id="lfc${clipCount}"><path d="${dB}"/></clipPath><path class="lf-patch" d="${dA}" clip-path="url(#lfc${clipCount})"/>`; };

  // torso: silhouette of the stacked sections
  function sections(list) {
    const ring = list.map((sec) => Array.from({ length: 36 }, (_, k) => P(sectionPoint(sk, sec, (k / 36) * Math.PI * 2))));
    const a0 = P(sk.sp.centre(list[0][0])), a1 = P(sk.sp.centre(list.at(-1)[0]));
    const len3 = LEN.torso * (list.at(-1)[0] - list[0][0]);
    if (Math.hypot(a1.x - a0.x, a1.y - a0.y) < len3 * 0.45) return smoothClosed(hull(ring.flat()));
    const left = [], right = [];
    let bottom = null, top = null;
    ring.forEach((r, i) => {
      const c0 = P(sk.sp.centre(list[i][0] - 0.03)), c1 = P(sk.sp.centre(list[i][0] + 0.03));
      const al = Math.hypot(c1.x - c0.x, c1.y - c0.y) || 1;
      const ax = { x: (c1.x - c0.x) / al, y: (c1.y - c0.y) / al }, pp = { x: -ax.y, y: ax.x };
      let lo = null, hi = null;
      r.forEach((q) => {
        const s = q.x * pp.x + q.y * pp.y, along = q.x * ax.x + q.y * ax.y;
        if (!lo || s < lo.s) lo = { s, q };
        if (!hi || s > hi.s) hi = { s, q };
        if (i === 0 && (!bottom || along < bottom.along)) bottom = { along, q };
        if (i === ring.length - 1 && (!top || along > top.along)) top = { along, q };
      });
      left.push(lo.q); right.push(hi.q);
    });
    pts.push(...left, ...right);
    return smoothClosed([bottom.q, ...left, top.q, ...right.reverse()]);
  }
  const secAt = (t) => {
    for (let i = 1; i < TORSO.length; i += 1) {
      if (t <= TORSO[i][0]) { const k = (t - TORSO[i - 1][0]) / (TORSO[i][0] - TORSO[i - 1][0]); return [t, ...[1, 2, 3].map((j) => lerp(TORSO[i - 1][j], TORSO[i][j], k))]; }
    }
    return [t, ...TORSO.at(-1).slice(1)];
  };
  function torsoLines() {
    const seen = (t, a) => {
      const M = sk.sp.frameAt(t), [, w, df, db] = secAt(t), c = Math.cos(a), s = Math.sin(a);
      const n = unit(add([0, 0, 0].map((_, i) => M[0][i] * c * w), M[2], s * (c >= 0 ? df : db)));
      return dot(n, cam.toViewer) > 0.14;
    };
    const curve = (list) => {
      const shown = list.filter(([t, a]) => seen(t, a));
      if (shown.length < 2 || shown.length < list.length - 1) return '';
      return smoothOpen(shown.map(([t, a, inset = 0]) => { const [, w, df, db] = secAt(t); return P(sectionPoint(sk, [t, w - inset, df - inset, db - inset], a)); }));
    };
    const out = [];
    [1, -1].forEach((s) => {
      if (!FEMALE) out.push(curve([[0.86, s * 80 * D], [0.74, s * 58 * D], [0.69, s * 30 * D], [0.71, s * 6 * D]])); // chest
      if (!FEMALE) out.push(curve([[0.62, s * 30 * D], [0.44, s * 34 * D], [0.24, s * 26 * D], [0.1, s * 12 * D]])); // abs edge
    });
    out.push(curve(FEMALE ? [[0.5, 0], [0.4, 0], [0.3, 0]] : [[0.62, 0], [0.45, 0], [0.24, 0]]));
    if (!FEMALE) [0.5, 0.38].forEach((t) => [1, -1].forEach((s) => out.push(curve([[t, s * 8 * D], [t + 0.008, s * 22 * D]]))));
    out.push(curve([[0.94, Math.PI], [0.7, Math.PI], [0.45, Math.PI], [0.22, Math.PI]])); // spine
    return out.filter(Boolean).join(' ');
  }

  const torsoKey = depthOf(sk.sp.centre(0.15), sk.sp.centre(0.5), sk.sp.centre(0.85));
  const neck = limb(sk.shoulderTop, sk.neckEnd, 'neck', sk.chest[0]);
  const torsoD = sections(TORSO);
  // clothes are drawn as their edges only: a line around the body where the cloth ends
  const band = (t) => {
    const sec = secAt(t), M = sk.sp.frameAt(t), run = [];
    let best = [];
    for (let k = -180; k <= 180; k += 12) {
      const a = k * D, c = Math.cos(a), sn = Math.sin(a);
      const n = unit(add([0, 0, 0].map((_, i) => M[0][i] * c * sec[1]), M[2], sn * (c >= 0 ? sec[2] : sec[3])));
      if (dot(n, cam.toViewer) > -0.05) run.push(P(sectionPoint(sk, sec, a)));
      else { if (run.length > best.length) best = run.slice(); run.length = 0; }
    }
    if (run.length > best.length) best = run;
    return best.length > 2 ? smoothOpen(best) : '';
  };
  push(torsoKey, path('lf-part', neck.outline), path('lf-part', torsoD), patch(neck.outline, torsoD), path('lf-line', torsoLines()),
    path('lf-line lf-hem', band(0.21)), FEMALE ? path('lf-line lf-hem', band(0.6)) : '');

  // head
  {
    const H = sk.neckFrame, c = sk.head;
    const at = (f, u, z) => add(add(add(c, H[0], f), H[1], u), H[2], z);
    const hp = [];
    for (let i = 0; i < 14; i += 1) for (let j = 1; j < 8; j += 1) {
      const th = (i / 14) * Math.PI * 2, ph = (j / 8) * Math.PI;
      hp.push(P(at(Math.cos(th) * Math.sin(ph) * 12.5, Math.cos(ph) * 14.5, Math.sin(th) * Math.sin(ph) * 11.5)));
    }
    [[9, -11, 4], [9, -11, -4], [11, -6, 6], [11, -6, -6], [13.5, 0, 0], [12, 3, 0]].forEach(([f, u, z]) => hp.push(P(at(f, u, z))));
    pts.push(...hp);
    const sideSeen = dot(H[2], cam.toViewer), s = Math.sign(sideSeen) || 1;
    let lines = '';
    if (Math.abs(sideSeen) > 0.25) {
      if (dot(H[0], cam.toViewer) > -0.5) lines += `${smoothOpen([P(at(-1, -6, s * 10.5)), P(at(5, -10, s * 8)), P(at(9.5, -11.5, s * 3))])}`;
    }
    if (FEMALE) { // hair tied in a bun at the back of the head
      const bun = [];
      for (let i = 0; i < 10; i += 1) for (let j = 1; j < 5; j += 1) {
        const th = (i / 10) * Math.PI * 2, ph = (j / 5) * Math.PI;
        bun.push(P(at(-13.5 + Math.cos(th) * Math.sin(ph) * 6, 7 + Math.cos(ph) * 6, Math.sin(th) * Math.sin(ph) * 6)));
      }
      pts.push(...bun);
      push(depthOf(at(-13.5, 7, 0)) + (dot(H[0], cam.toViewer) > 0 ? 3 : 5), path('lf-part', smoothClosed(hull(bun))));
      if (Math.abs(sideSeen) > 0.25) lines += ` ${smoothOpen([P(at(9, 9, s * 6)), P(at(2, 8, s * 11)), P(at(-4, 2, s * 11.3)), P(at(-9, -6, s * 8))])}`;
    }
    push(depthOf(c) + 4, path('lf-part', smoothClosed(hull(hp))), path('lf-line', lines));
  }

  // limbs
  Object.values(sk.sides).forEach((j) => {
    const neg = (v) => v.map((x) => -x);
    const thigh = limb(j.knee, j.hip, 'thigh', j.thighF[0]);
    const shin = limb(j.ankle, j.knee, 'shin', j.shinF[0]);
    const kThigh = depthOf(j.hip, j.knee), kShin = depthOf(j.knee, j.ankle);
    push(kThigh, part(thigh));
    push(Math.max(kThigh, torsoKey) + 0.02, patch(thigh.outline, torsoD), path('lf-line lf-hem', thigh.cross(FEMALE ? 0.7 : 0.5)));
    push(kShin, part(shin));
    push(Math.max(kThigh, kShin) + 0.01, patch(thigh.outline, shin.outline));
    const fp = FOOT.map((q) => P(footPoint(j, q)));
    pts.push(...fp);
    const fs = Math.sign(dot(j.footF[2], cam.toViewer)) || 1;
    const sole = smoothOpen([[-8.5, -4, fs * 5], [10, -4.5, fs * 5], [26, -4, fs * 3]].map((q) => P(footPoint(j, q))));
    push(depthOf(j.ankle, footPoint(j, [20, -3, 0])) + 0.5, path('lf-part', smoothClosed(hull(fp))), path('lf-line', sole));
    const upper = limb(j.shoulder, j.elbow, 'upperArm', neg(j.armF[0]));
    const fore = limb(j.elbow, j.hand, 'forearm', neg(j.foreF[0]));
    const kUp = depthOf(j.shoulder, j.elbow), kFo = depthOf(j.elbow, j.hand);
    push(kUp, part(upper)); push(kFo, part(fore));
    push(Math.max(kUp, kFo) + 0.01, patch(upper.outline, fore.outline));
    const h = P(j.hand);
    push(depthOf(j.hand) + 1.5, path('lf-part', smoothClosed(Array.from({ length: 8 }, (_, i) => { const a = (i / 8) * Math.PI * 2; return { x: h.x + Math.cos(a) * 7.6, y: h.y + Math.sin(a) * 7 }; }))));
  });

  // equipment (positions are in the same space as the placed figure)
  const W = (p) => cam.project(p);
  const box = (x0, x1, y0, y1, z0, z1, key) => {
    const c = [[x0, y0, z0], [x1, y0, z0], [x1, y1, z0], [x0, y1, z0], [x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]];
    const faces = [[0, 1, 2, 3], [4, 5, 6, 7], [0, 1, 5, 4], [3, 2, 6, 7], [0, 3, 7, 4], [1, 2, 6, 5]];
    const svg = faces.map((f) => ({ d: f.reduce((a, i) => a + cam.depth(c[i]), 0) / 4, p: polyPath(f.map((i) => W(c[i]))) }))
      .sort((a, b) => a.d - b.d).map((f) => path('lf-eq', f.p)).join('');
    c.forEach((q) => pts.push(W(q)));
    items.push({ key, svg });
  };
  const disk = (c, r, axis) => {
    const a = unit(cross(axis, Math.abs(axis[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0])), b = cross(axis, a);
    const ring = Array.from({ length: 20 }, (_, i) => { const t = (i / 20) * Math.PI * 2; return W(add(add(c, a, Math.cos(t) * r), b, Math.sin(t) * r)); });
    pts.push(...ring);
    return smoothClosed(ring);
  };
  const rod = (a3, b3, r) => {
    const a = W(a3), b = W(b3), L = Math.hypot(b.x - a.x, b.y - a.y) || 0.001;
    const n = { x: (-(b.y - a.y) / L) * r, y: ((b.x - a.x) / L) * r };
    pts.push(a, b);
    return polyPath([{ x: a.x + n.x, y: a.y + n.y }, { x: b.x + n.x, y: b.y + n.y }, { x: b.x - n.x, y: b.y - n.y }, { x: a.x - n.x, y: a.y - n.y }]);
  };
  const hands = () => [mv(sk.sides.right.hand), mv(sk.sides.left.hand)];
  (rig.equipment ?? []).forEach((eq) => {
    if (eq.type === 'mat') box(eq.from, eq.to, -1.5, 0, -30, 30, -1e6);
    if (eq.type === 'bench') {
      const [x0, x1, z0, z1] = eq.across ? [eq.x - 15, eq.x + 15, -62, 62] : [eq.x - 60, eq.x + 60, -15, 15];
      const zl = eq.across ? [[z0 + 8, z0 + 14], [z1 - 14, z1 - 8]] : [[-12, 12], [-12, 12]];
      const xl = eq.across ? [[x0 + 3, x1 - 3], [x0 + 3, x1 - 3]] : [[x0 + 8, x0 + 14], [x1 - 14, x1 - 8]];
      [0, 1].map((i) => ({ i, d: cam.depth([(xl[i][0] + xl[i][1]) / 2, 0, (zl[i][0] + zl[i][1]) / 2]) })).sort((a, b) => a.d - b.d)
        .forEach(({ i }) => box(xl[i][0], xl[i][1], -eq.height + 9, 0, zl[i][0], zl[i][1], -1e5 + i));
      box(x0, x1, -eq.height, -eq.height + 9, z0, z1, -1e5 + 5);
    }
    if (eq.type === 'pullup_bar') {
      const [a, b] = hands(), c = add(a, sub(b, a), 0.5), ax = [0, 0, 1];
      const e0 = add(c, ax, -70), e1 = add(c, ax, 70), up = [0, -3, 0];
      items.push({ key: cam.depth(c) - 2, svg: path('lf-eq', rod(add(e0, up), add(e1, up), 2.6)) });
    }
    if (eq.type === 'dumbbell') {
      Object.values(sk.sides).forEach((j) => {
        const c = mv(j.hand), ax = eq.axis === 'side' ? sk.chest[2] : j.foreF[0];
        const e0 = add(c, ax, -10), e1 = add(c, ax, 10);
        const ends = [e0, e1].sort((p, q) => cam.depth(p) - cam.depth(q));
        items.push({ key: cam.depth(c) - 3, svg: path('lf-eq', disk(ends[0], 7, ax)) + path('lf-eq', rod(e0, e1, 2)) });
        items.push({ key: cam.depth(c) + 6, svg: path('lf-eq', disk(ends[1], 7, ax)) });
      });
    }
    if (eq.type === 'barbell') {
      let c, ax;
      if (eq.on === 'shoulders') { // across the upper back, as in a back squat
        c = mv(add(add(sk.shoulderTop, sk.chest[0], -9), sk.chest[1], -1)); ax = sk.chest[2];
      } else if (eq.on === 'hips') {
        const t = 0.1, M = sk.sp.frameAt(t);
        c = mv(add(sk.sp.centre(t), M[0], 15)); ax = M[2];
      } else { const [a, b] = hands(); c = add(a, sub(b, a), 0.5); ax = unit(sub(a, b)); }
      const r = eq.plate ?? 22;
      const far = cam.depth(add(c, ax, 1)) > cam.depth(c) ? -1 : 1;
      const plate = (s) => { const q = add(c, ax, s * 52); return path('lf-eq', disk(q, r, ax)) + path('lf-line', disk(q, r * 0.62, ax)) + path('lf-eq', disk(q, 3.5, ax)); };
      items.push({ key: cam.depth(add(c, ax, far * 52)) - 30, svg: plate(far) });
      items.push({ key: cam.depth(c) + 14, svg: path('lf-eq', rod(add(c, ax, -66), add(c, ax, 66), 2)) });
      items.push({ key: cam.depth(add(c, ax, -far * 52)) + 30, svg: plate(-far) });
    }
  });

  items.sort((a, b) => a.key - b.key);
  return { svg: items.map((i) => i.svg).join(''), pts };
}

function prepare(rig) {
  setBody(rig.body);
  const a = place(rig, rig.start), b = place(rig, rig.end);
  // equipment that carries a body part stands where that part is in the end pose
  const equipment = (rig.equipment ?? []).map((eq) => {
    if (!eq.under) return eq;
    const pts = surface(skeleton(b.pose))[eq.under].map((p) => add(p, b.offset));
    const low = lowest(pts);
    return { ...eq, x: centreOf(pts.filter((p) => p[1] > low - 3))[0] + (eq.shift ?? 0) };
  });
  return { rig: { ...rig, equipment }, a, b, view: rig.view ?? 'front' };
}
function frame(prep, t) {
  setBody(prep.rig.body);
  const p = t >= 1 ? prep.b : prep.a;
  return draw(prep.rig, p.pose, p.offset, prep.view);
}
// One view box for the whole movement, so nothing jumps between the pictures.
function viewBox(prep, W = 300, H = 280) {
  const pts = [0, 1].flatMap((t) => frame(prep, t).pts);
  const pad = 16;
  let minX = Math.min(...pts.map((p) => p.x)) - pad, maxX = Math.max(...pts.map((p) => p.x)) + pad;
  let minY = Math.min(...pts.map((p) => p.y)) - pad, maxY = Math.max(...pts.map((p) => p.y)) + pad;
  const scale = Math.max((maxX - minX) / W, (maxY - minY) / H);
  const cx = (minX + maxX) / 2, cy = (minY + maxY) / 2;
  return `${f1(cx - (W * scale) / 2)} ${f1(cy - (H * scale) / 2)} ${f1(W * scale)} ${f1(H * scale)}`;
}
// a slight wobble so the lines read as drawn by hand
const INK = '<filter id="lf-ink" x="-5%" y="-5%" width="110%" height="110%"><feTurbulence type="fractalNoise" baseFrequency="0.03" numOctaves="2" seed="4" result="n"/><feDisplacementMap in="SourceGraphic" in2="n" scale="3.4" xChannelSelector="R" yChannelSelector="G"/></filter>';

// True for pose data this figure can draw.
export const canDraw = (rig) => Boolean(rig && rig.start && rig.end);

// Draws one of the two pictures. opts.still: 0 = start, −1 = end. opts.body: 'male' | 'female'.
// opts.label: accessible name. Both pictures share one view box, so the crossfade does not jump.
export function renderLineFigure(container, rig, opts = {}) {
  const prep = prepare({ ...rig, body: opts.body === 'female' ? 'female' : 'male' });
  const picture = frame(prep, (opts.still ?? 0) < 0 ? 1 : 0).svg;
  const box = viewBox(prep);
  container.innerHTML = `<svg class="lf" viewBox="${box}" xmlns="http://www.w3.org/2000/svg" role="img">${INK}<g filter="url(#lf-ink)">${picture}</g></svg>`;
  const svg = container.firstElementChild;
  svg.setAttribute('aria-label', opts.label ?? '');
  return svg;
}
