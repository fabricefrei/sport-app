// The coach's exercise drawing: one still pose of a 3D figure template, seen at an angle from
// the front-right and drawn as black line art, so it sits next to the Everkinetic drawings.
// An exercise stores only data, written once by the AI and validated like any other output:
//   root       'standing' (feet on the floor) or 'seated' (hip fixed on a seat)
//   keyframes  2 or more poses; the first is the start position, the last the end position.
//              Segment angles in degrees in the side plane, from straight up, positive = forward.
//              Optional <segment>Len (0.2–1) means the segment also points sideways out of the
//              side plane by the remaining length (e.g. flared elbows).
//   relative   segments whose angle is added to the torso angle (arms that move with the torso)
//   equipment  load: barbell | dumbbell | cable; cable: {x, y} anchor in the side plane, or
//              side: true for a cable coming from the side; bench: side-view polygons;
//              grip: half-width between the hands (optional, sensible default per load)
// Both arms and both legs move the same way (bilateral exercises).

const NS = 'http://www.w3.org/2000/svg';
const LEN = { shin: 64, thigh: 66, torso: 84, upperArm: 44, forearm: 40 };
const YAW = (54 * Math.PI) / 180; // turned towards the viewer
const PITCH = (9 * Math.PI) / 180; // seen slightly from above
const C = Math.cos(YAW), S = Math.sin(YAW), CP = Math.cos(PITCH), SP = Math.sin(PITCH);
const HIP_Z = 10.5, SHOULDER_Z = 21;

const rad = (deg) => (deg * Math.PI) / 180;
const dir = (deg) => ({ x: Math.sin(rad(deg)), y: -Math.cos(rad(deg)) });
const lerp = (a, b, t) => a + (b - a) * t;
const v3 = (x, y, z = 0) => ({ x, y, z });
const plus = (a, b, k = 1) => v3(a.x + b.x * k, a.y + b.y * k, (a.z ?? 0) + (b.z ?? 0) * k);
const f1 = (v) => v.toFixed(1);

// 3D → screen. depth grows towards the viewer.
const depth = (p) => p.x * S + (p.z ?? 0) * C;
const project = (p) => ({ x: p.x * C - (p.z ?? 0) * S, y: p.y * CP + depth(p) * SP });

function el(name, attrs = {}) {
  const node = document.createElementNS(NS, name);
  Object.entries(attrs).forEach(([k, v]) => node.setAttribute(k, v));
  return node;
}

// ---------- pose in the side plane, then 3D ----------

function sidePose(rig, a) {
  const ang = { ...a };
  (rig.relative ?? []).forEach((s) => { ang[s] = (a[s] ?? 0) + a.torso; });
  const len = (s) => LEN[s] * (a[`${s}Len`] ?? 1);
  const at = (p, d, l) => ({ x: p.x + d.x * l, y: p.y + d.y * l });
  let ankle, knee, hip;
  if (rig.root === 'seated') {
    hip = { x: 0, y: 0 };
    knee = at(hip, dir(ang.thigh + 180), len('thigh'));
    ankle = at(knee, dir(ang.shin + 180), len('shin'));
  } else {
    ankle = { x: 0, y: 0 };
    knee = at(ankle, dir(ang.shin), len('shin'));
    hip = at(knee, dir(ang.thigh), len('thigh'));
  }
  const shoulderTop = at(hip, dir(ang.torso), LEN.torso);
  const shoulder = at(hip, dir(ang.torso), LEN.torso - 7);
  const headDeg = ang.torso * 0.6 + (a.head ?? 0);
  const neckEnd = at(shoulderTop, dir(headDeg), 10);
  const head = at(neckEnd, dir(headDeg), 12);
  const elbow = at(shoulder, dir(ang.upperArm), len('upperArm'));
  const hand = at(elbow, dir(ang.forearm), len('forearm'));
  const footDir = rig.root === 'seated' ? dir(ang.shin + 90) : { x: 1, y: 0 };
  return { ang, ankle, knee, hip, shoulderTop, shoulder, neckEnd, head, headDeg, elbow, hand, footDir, a };
}

// One side of the body in 3D. side = +1 near (towards the viewer), −1 far.
function sideJoints(rig, sp, side) {
  const out = (s) => LEN[s] * Math.sqrt(Math.max(0, 1 - (sp.a[`${s}Len`] ?? 1) ** 2));
  const shoulder = v3(sp.shoulder.x, sp.shoulder.y, side * SHOULDER_Z);
  const elbow = v3(sp.elbow.x, sp.elbow.y, side * (SHOULDER_Z + out('upperArm')));
  const load = rig.equipment?.load;
  const grip = rig.equipment?.grip ?? (load === 'barbell' ? 31 : load === 'cable' ? 6 : null);
  const handZ = grip == null ? elbow.z + side * out('forearm') : side * grip;
  return {
    hip: v3(sp.hip.x, sp.hip.y, side * HIP_Z),
    knee: v3(sp.knee.x, sp.knee.y, side * (HIP_Z + 2)),
    ankle: v3(sp.ankle.x, sp.ankle.y, side * (HIP_Z + 4)),
    shoulder, elbow, hand: v3(sp.hand.x, sp.hand.y, handZ),
  };
}

// ---------- 2D helpers ----------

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
  const cross = (o, a, b) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
  const lower = [], upper = [];
  pts.forEach((p) => { while (lower.length >= 2 && cross(lower.at(-2), lower.at(-1), p) <= 0) lower.pop(); lower.push(p); });
  pts.slice().reverse().forEach((p) => { while (upper.length >= 2 && cross(upper.at(-2), upper.at(-1), p) <= 0) upper.pop(); upper.push(p); });
  return [...lower.slice(0, -1), ...upper.slice(0, -1)];
}

const polyPath = (pts) => `M${pts.map((p) => `${f1(p.x)} ${f1(p.y)}`).join(' L')} Z`;

// ---------- limbs ----------

// Muscular outlines: [t from the first joint, half-width on the front, on the back].
const PROFILE = {
  thigh: [[0, 7.5, 7.5], [0.14, 9, 8.5], [0.42, 12.5, 10.5], [0.72, 13.5, 12.5], [1, 12.5, 14]],
  shin: [[0, 4.5, 5], [0.3, 5, 6.5], [0.6, 6, 10], [0.84, 6.5, 8.5], [1, 7.5, 7.5]],
  upperArm: [[0, 10, 10], [0.18, 10.5, 9.5], [0.5, 8.5, 8.5], [0.84, 6.5, 6.5], [1, 6, 6]],
  forearm: [[0, 6, 6.5], [0.25, 7.5, 7], [0.6, 5.5, 5], [1, 4.2, 4.2]],
  neck: [[0, 7.5, 7.5], [1, 6.5, 6.5]],
};
// Muscle and contour lines drawn inside each limb: lists of [t, across] (across > 0 = front).
const LIMB_LINES = {
  thigh: [
    [[0.08, 2], [0.2, 6], [0.3, 8]], // inner quad teardrop above the knee
    [[0.22, 1], [0.5, 3], [0.82, 4]], // line between the quad heads
    [[0.25, -3], [0.55, -5.5], [0.8, -6]], // hamstring edge
  ],
  shin: [[[0.35, -1], [0.6, -4], [0.82, -3]], [[0.2, 2], [0.55, 2.5], [0.85, 2]]],
  upperArm: [
    [[0.05, -8], [0.22, -1], [0.3, 7]], // lower edge of the deltoid
    [[0.4, 0.5], [0.62, 0.5], [0.84, 0]], // biceps / triceps split
  ],
  forearm: [[[0.1, 2], [0.3, 2.5], [0.5, 1.2]]],
};
const FRONT_SIGN = { shin: 1, thigh: 1, neck: 1, upperArm: -1, forearm: -1 };

// Screen frame of a limb between two 3D joints. The front side is the projected side-plane normal.
function limbFrame(a3, b3, seg) {
  const a = project(a3), b = project(b3);
  const L = Math.hypot(b.x - a.x, b.y - a.y) || 0.001;
  const u = { x: (b.x - a.x) / L, y: (b.y - a.y) / L };
  const n = { x: -u.y, y: u.x };
  // side-plane direction of the segment and its front normal
  const sx = b3.x - a3.x, sy = b3.y - a3.y;
  const sl = Math.hypot(sx, sy) || 0.001;
  const fSide = { x: (-sy / sl) * FRONT_SIGN[seg], y: (sx / sl) * FRONT_SIGN[seg] };
  // the side normal (-u.y,u.x) of an upward segment (0,-1) is (1,0) = forward
  const fScreen = project(v3(fSide.x, fSide.y, 0));
  const sign = fScreen.x * n.x + fScreen.y * n.y >= 0 ? 1 : -1;
  const front = { x: n.x * sign, y: n.y * sign };
  return { L, at: (t, across) => ({ x: a.x + u.x * L * t + front.x * across, y: a.y + u.y * L * t + front.y * across }) };
}

function limbOutline(a3, b3, seg, from = 0, to = 1, extra = 0) {
  const { at, L } = limbFrame(a3, b3, seg);
  const prof = PROFILE[seg];
  const width = (t, k) => {
    for (let i = 1; i < prof.length; i += 1) {
      if (t <= prof[i][0]) return lerp(prof[i - 1][k], prof[i][k], (t - prof[i - 1][0]) / (prof[i][0] - prof[i - 1][0])) + extra;
    }
    return prof.at(-1)[k] + extra;
  };
  const ts = [from, ...prof.map((q) => q[0]).filter((t) => t > from && t < to), to];
  const capA = from === 0 ? (width(0, 1) + width(0, 2)) / 2 / L : 0;
  const capB = to === 1 ? (width(1, 1) + width(1, 2)) / 2 / L : 0;
  return smoothClosed([
    ...ts.map((t) => at(t, width(t, 1))),
    at(to + capB * 0.9, 0),
    ...ts.slice().reverse().map((t) => at(t, -width(t, 2))),
    at(from - capA * 0.9, 0),
  ]);
}

function limbLines(a3, b3, seg) {
  const { at, L } = limbFrame(a3, b3, seg);
  if (L < 14) return ''; // pointing at the viewer: no room for lines
  return (LIMB_LINES[seg] ?? []).map((line) => smoothOpen(line.map(([t, across]) => at(t, across)))).join(' ');
}

// ---------- torso: stacked cross-sections ----------

// [t along hip → shoulder top, half-width, depth to the front, depth to the back]
const TORSO = [
  [-0.12, 15, 7, 10], [-0.04, 20, 10, 14], [0.06, 20.5, 11, 15.5], [0.2, 18.5, 11, 12.5], [0.36, 17, 11, 9.5],
  [0.52, 18.5, 12, 10.5], [0.68, 21, 14, 12], [0.8, 22.5, 14.5, 12.5], [0.9, 23, 12, 12], [0.97, 19.5, 8, 10], [1.04, 9.5, 4, 6],
];
const SHORTS = TORSO.filter(([t]) => t <= 0.2).map(([t, w, df, db]) => [t, w + 1.5, df + 1.2, db + 1.2]).concat([[0.24, 19.5, 12.2, 13.7]]);

function torsoFrame(sp) {
  const L = Math.hypot(sp.shoulderTop.x - sp.hip.x, sp.shoulderTop.y - sp.hip.y);
  const u = v3((sp.shoulderTop.x - sp.hip.x) / L, (sp.shoulderTop.y - sp.hip.y) / L, 0);
  const f = v3(-u.y, u.x, 0);
  const z = v3(0, 0, 1);
  // point at height t, angle a (0 = front centre, +90° = near side), on a section [w, df, db]
  const point = (t, a, w, df, db) => {
    const c = Math.cos(a), s = Math.sin(a);
    return plus(plus(plus(v3(sp.hip.x, sp.hip.y, 0), u, L * t), f, c * (c >= 0 ? df : db)), z, s * w);
  };
  const normal = (a, w, df, db) => {
    const c = Math.cos(a), s = Math.sin(a);
    return plus(v3(f.x * c * w, f.y * c * w, 0), z, s * (c >= 0 ? df : db));
  };
  return { u, f, L, point, normal };
}

function sectionHull(sp, sections) {
  const tf = torsoFrame(sp);
  const a0 = project(plus(v3(sp.hip.x, sp.hip.y, 0), tf.u, 0));
  const a1 = project(plus(v3(sp.hip.x, sp.hip.y, 0), tf.u, tf.L));
  const ax = { x: a1.x - a0.x, y: a1.y - a0.y };
  const al = Math.hypot(ax.x, ax.y) || 1;
  const axis = { x: ax.x / al, y: ax.y / al };
  const perp = { x: -axis.y, y: axis.x };
  const left = [], right = [];
  let bottom = null, top = null;
  sections.forEach(([t, w, df, db], i) => {
    let lo = null, hi = null;
    for (let k = 0; k < 36; k += 1) {
      const q = project(tf.point(t, (k / 36) * Math.PI * 2, w, df, db));
      const s = q.x * perp.x + q.y * perp.y;
      const along = q.x * axis.x + q.y * axis.y;
      if (!lo || s < lo.s) lo = { s, q };
      if (!hi || s > hi.s) hi = { s, q };
      if (i === 0 && (!bottom || along < bottom.along)) bottom = { along, q };
      if (i === sections.length - 1 && (!top || along > top.along)) top = { along, q };
    }
    left.push(lo.q); right.push(hi.q);
  });
  return smoothClosed([bottom.q, ...left, top.q, ...right.reverse()]);
}

// Surface lines on the torso (chest, abs, collarbones, obliques), drawn only where they face the viewer.
const VIEW = v3(S, 0, C);
function sectionAt(t) {
  for (let i = 1; i < TORSO.length; i += 1) {
    if (t <= TORSO[i][0]) {
      const k = (t - TORSO[i - 1][0]) / (TORSO[i][0] - TORSO[i - 1][0]);
      return [1, 2, 3].map((j) => lerp(TORSO[i - 1][j], TORSO[i][j], k));
    }
  }
  return TORSO.at(-1).slice(1);
}
function torsoLines(sp) {
  const tf = torsoFrame(sp);
  const visible = (t, a) => {
    const [w, df, db] = sectionAt(t);
    const n = tf.normal(a, w, df, db);
    return (n.x * VIEW.x + n.z * VIEW.z) / Math.hypot(n.x, n.y, n.z) > 0.12;
  };
  const curve = (pts) => {
    const shown = pts.filter(([t, a]) => visible(t, a));
    if (shown.length < 2) return '';
    return smoothOpen(shown.map(([t, a, inset = 0]) => {
      const [w, df, db] = sectionAt(t);
      return project(tf.point(t, a, w - inset, df - inset, db - inset));
    }));
  };
  const D = Math.PI / 180;
  const lines = [];
  [1, -1].forEach((side) => {
    // lower edge of the chest muscle, from the armpit to the breastbone
    lines.push(curve([[0.86, side * 80 * D], [0.74, side * 58 * D], [0.69, side * 30 * D], [0.71, side * 6 * D]]));
    // collarbone
    lines.push(curve([[0.99, side * 6 * D, 1.5], [1.0, side * 40 * D, 1], [0.97, side * 75 * D, 1]]));
    // oblique edge of the abs
    lines.push(curve([[0.62, side * 30 * D], [0.44, side * 34 * D], [0.24, side * 26 * D], [0.1, side * 12 * D]]));
    // serratus / side of the ribcage
    lines.push(curve([[0.7, side * 88 * D], [0.6, side * 80 * D], [0.5, side * 78 * D]]));
  });
  lines.push(curve([[0.62, 0], [0.45, 0], [0.24, 0]])); // centre line of the abs
  [0.54, 0.44, 0.34].forEach((t) => lines.push(curve([[t, -24 * D], [t + 0.01, 0], [t, 24 * D]])));
  return lines.filter(Boolean).join(' ');
}

// ---------- head, hands, feet ----------

function headParts(sp) {
  const up = dir(sp.headDeg);
  const fw = { x: -up.y, y: up.x };
  const c = v3(sp.head.x, sp.head.y, 0);
  const at = (f, u, z) => v3(c.x + fw.x * f + up.x * u, c.y + fw.y * f + up.y * u, z);
  const pts = [];
  for (let i = 0; i < 14; i += 1) {
    for (let j = 1; j < 8; j += 1) {
      const th = (i / 14) * Math.PI * 2, ph = (j / 8) * Math.PI;
      pts.push(project(at(Math.cos(th) * Math.sin(ph) * 12.5, Math.cos(ph) * 14.5, Math.sin(th) * Math.sin(ph) * 11.5)));
    }
  }
  [[9, -11, 4], [9, -11, -4], [11, -6, 6], [11, -6, -6], [13.5, 0, 0], [12, 3, 0]].forEach(([f, u, z]) => pts.push(project(at(f, u, z))));
  const outline = smoothClosed(hull(pts));
  const ear = smoothClosed(Array.from({ length: 8 }, (_, i) => {
    const a = (i / 8) * Math.PI * 2;
    return project(at(-1.5 + Math.cos(a) * 3, -1 + Math.sin(a) * 4.5, 11.2));
  }));
  const jaw = smoothOpen([project(at(-1, -6, 10.5)), project(at(5, -10, 8)), project(at(9.5, -11.5, 3))]);
  return { outline, lines: `${ear} ${jaw}` };
}

function handPath(h) {
  const c = project(h);
  return smoothClosed(Array.from({ length: 8 }, (_, i) => {
    const a = (i / 8) * Math.PI * 2;
    return { x: c.x + Math.cos(a) * 6, y: c.y + Math.sin(a) * 5.5 };
  }));
}

function footParts(sp, j) {
  const along = v3(sp.footDir.x, sp.footDir.y, 0);
  const up = v3(along.y, -along.x, 0);
  const at = (t, h, w) => plus(plus(plus(j.ankle, along, t), up, h), v3(0, 0, 1), w);
  const pts = [];
  [[-8, -7, 5], [-8, -7, -5], [24, -7, 4.5], [24, -7, -4.5], [27, -4, 3], [27, -4, -3], [22, -1, 4], [22, -1, -4],
    [10, 4, 5], [10, 4, -5], [0, 8, 5], [0, 8, -5], [-9, 2, 4.5], [-9, 2, -4.5]].forEach(([t, h, w]) => pts.push(project(at(t, h, w))));
  const side = Math.sign(j.ankle.z) || 1;
  const sole = smoothOpen([project(at(-8.5, -4, side * 5)), project(at(10, -4.5, side * 5)), project(at(26, -4, side * 3))]);
  return { outline: smoothClosed(hull(pts)), lines: sole };
}

// ---------- equipment ----------

function disk(center, r, normal = 'z') {
  return smoothClosed(Array.from({ length: 16 }, (_, i) => {
    const a = (i / 16) * Math.PI * 2;
    const p = normal === 'z'
      ? v3(center.x + Math.cos(a) * r, center.y + Math.sin(a) * r, center.z)
      : v3(center.x, center.y + Math.sin(a) * r, center.z + Math.cos(a) * r);
    return project(p);
  }));
}

function barPath(a3, b3, r) {
  const a = project(a3), b = project(b3);
  const L = Math.hypot(b.x - a.x, b.y - a.y) || 0.001;
  const n = { x: (-(b.y - a.y) / L) * r, y: ((b.x - a.x) / L) * r };
  return polyPath([{ x: a.x + n.x, y: a.y + n.y }, { x: b.x + n.x, y: b.y + n.y }, { x: b.x - n.x, y: b.y - n.y }, { x: a.x - n.x, y: a.y - n.y }]);
}

function prism(poly, z0, z1) {
  const far = poly.map(([x, y]) => project(v3(x, y, z0)));
  const near = poly.map(([x, y]) => project(v3(x, y, z1)));
  return { outline: polyPath(hull([...far, ...near])), face: polyPath(near) };
}

// ---------- drawing ----------

let count = 0;

function drawPose(rig, key) {
  const sp = sidePose(rig, key);
  const near = sideJoints(rig, sp, 1);
  const far = sideJoints(rig, sp, -1);
  const eq = rig.equipment ?? {};
  const parts = []; // [class, d]
  const part = (d) => parts.push(['lf-part', d]);
  const line = (d) => d && parts.push(['lf-line', d]);
  const eqPart = (d) => parts.push(['lf-eq', d]);

  // bench and machine behind the body
  (eq.bench ?? []).forEach((poly) => { const p = prism(poly, -16, 16); eqPart(p.outline); parts.push(['lf-eq-edge', p.face]); });
  let anchor = null;
  if (eq.cable) {
    anchor = eq.cable.side ? v3(sp.hand.x + 6, eq.cable.y, -95) : v3(eq.cable.x, eq.cable.y, 0);
    const floor = rig.root === 'seated' ? (eq.floor ?? 60) : 7;
    const top = Math.min(anchor.y, floor) - 28;
    const box = [[anchor.x - 6, top], [anchor.x + 6, top], [anchor.x + 6, floor], [anchor.x - 6, floor]];
    const post = prism(box, anchor.z - 6, anchor.z + 6);
    eqPart(post.outline); parts.push(['lf-eq-edge', post.face]);
    eqPart(disk(plus(anchor, v3(0, 0, 0)), 6.5, eq.cable.side ? 'z' : 'x'));
  }

  const handsBehind = sp.hand.x < sp.shoulder.x - 4 && eq.load === 'barbell';
  const plate = (side) => {
    const c = v3(sp.hand.x, sp.hand.y, side * 50);
    eqPart(disk(c, 20)); line(disk(c, 12.5)); eqPart(disk(c, 3.5));
  };
  const bar = () => eqPart(barPath(v3(sp.hand.x, sp.hand.y, -64), v3(sp.hand.x, sp.hand.y, 64), 2));
  const dumbbell = (h, side) => {
    const a = plus(h, v3(0, 0, -side * 12)), b = plus(h, v3(0, 0, side * 12));
    eqPart(barPath(a, b, 2.2));
    eqPart(disk(a, 8)); eqPart(disk(b, 8));
  };

  const torsoDepth = depth(v3(sp.shoulder.x, sp.shoulder.y, 0));
  const arm = (j, which) => {
    const segs = [
      ['upperArm', j.shoulder, j.elbow],
      ['forearm', j.elbow, j.hand],
    ];
    segs.forEach(([seg, a, b]) => {
      const inFront = (depth(a) + depth(b)) / 2 > torsoDepth;
      if (which === 'all' || (which === 'front') === inFront) {
        part(limbOutline(a, b, seg)); line(limbLines(a, b, seg));
      }
    });
    const handFront = depth(j.hand) > torsoDepth;
    if (which === 'all' || (which === 'front') === handFront) part(handPath(j.hand));
  };
  const leg = (j) => {
    part(limbOutline(j.knee, j.hip, 'thigh')); line(limbLines(j.knee, j.hip, 'thigh'));
    parts.push(['lf-part lf-cloth', limbOutline(j.knee, j.hip, 'thigh', 0.62, 0.93, 1.2)]);
    part(limbOutline(j.ankle, j.knee, 'shin')); line(limbLines(j.ankle, j.knee, 'shin'));
    const foot = footParts(sp, j); part(foot.outline); line(foot.lines);
  };

  if (eq.load === 'barbell') plate(-1);
  if (eq.load === 'dumbbell' && depth(far.hand) <= torsoDepth) dumbbell(far.hand, -1);
  arm(far, 'back');
  leg(far);
  if (handsBehind) bar();
  part(limbOutline(v3(sp.shoulderTop.x, sp.shoulderTop.y, 0), v3(sp.neckEnd.x, sp.neckEnd.y, 0), 'neck'));
  part(sectionHull(sp, TORSO));
  line(torsoLines(sp));
  const head = headParts(sp); part(head.outline); line(head.lines);
  parts.push(['lf-part lf-cloth', sectionHull(sp, SHORTS)]);
  leg(near);
  arm(far, 'front');
  if (eq.load === 'dumbbell' && depth(far.hand) > torsoDepth) dumbbell(far.hand, -1);
  if (eq.load === 'barbell' && !handsBehind) bar();
  if (anchor) {
    const hands = v3((near.hand.x + far.hand.x) / 2, (near.hand.y + far.hand.y) / 2, (near.hand.z + far.hand.z) / 2);
    const a = project(anchor), h = project(hands);
    parts.push(['lf-cable', `M${f1(a.x)} ${f1(a.y)} L${f1(h.x)} ${f1(h.y)}`]);
  }
  arm(near, 'all');
  if (eq.load === 'dumbbell') dumbbell(near.hand, 1);
  if (eq.load === 'barbell') plate(1);
  if (eq.load === 'cable') eqPart(barPath(plus(near.hand, v3(0, -2, 3)), plus(far.hand, v3(0, -2, -3)), 2.5));

  // points for fitting the view box
  const pts = [near, far].flatMap((j) => [j.ankle, j.knee, j.hip, j.shoulder, j.elbow, j.hand]).map(project);
  pts.push(project(v3(sp.head.x, sp.head.y - 16, 0)), project(v3(sp.ankle.x + 26, sp.ankle.y + 7, HIP_Z)), project(v3(sp.ankle.x - 9, sp.ankle.y + 7, -HIP_Z)));
  if (eq.load === 'barbell') [-1, 1].forEach((s) => pts.push(project(v3(sp.hand.x, sp.hand.y - 21, s * 64)), project(v3(sp.hand.x, sp.hand.y + 21, s * 64))));
  (eq.bench ?? []).flat().forEach(([x, y]) => [-16, 16].forEach((z) => pts.push(project(v3(x, y, z)))));
  if (anchor) {
    const floor = rig.root === 'seated' ? (eq.floor ?? 60) : 7;
    [-6, 6].forEach((dz) => pts.push(project(v3(anchor.x, Math.min(anchor.y, 0) - 28, anchor.z + dz)), project(v3(anchor.x + 6, floor, anchor.z + dz))));
  }
  return { parts, pts };
}

// Draws one keyframe of the rig. opts.still: 0 = start, −1 = end. opts.label: accessible name.
// Both the start and end pose share one view box, so the crossfade does not jump.
export function renderLineFigure(container, rig, opts = {}) {
  const keys = rig.keyframes;
  const start = drawPose(rig, keys[0]);
  const end = drawPose(rig, keys[keys.length - 1]);
  const shown = (opts.still ?? 0) < 0 ? end : start;

  const pts = [...start.pts, ...end.pts];
  const pad = 14;
  let minX = Math.min(...pts.map((p) => p.x)) - pad, maxX = Math.max(...pts.map((p) => p.x)) + pad;
  let minY = Math.min(...pts.map((p) => p.y)) - pad, maxY = Math.max(...pts.map((p) => p.y)) + pad;
  const W = 300, H = 280;
  const scale = Math.max((maxX - minX) / W, (maxY - minY) / H);
  const cx = (minX + maxX) / 2, cy = (minY + maxY) / 2;
  minX = cx - (W * scale) / 2; minY = cy - (H * scale) / 2;

  count += 1;
  const svg = el('svg', {
    viewBox: `${f1(minX)} ${f1(minY)} ${f1(W * scale)} ${f1(H * scale)}`,
    class: 'lf', role: 'img', 'aria-label': opts.label ?? rig.name, id: `lf${count}`,
  });
  shown.parts.forEach(([cls, d]) => svg.append(el('path', { class: cls, d })));
  container.replaceChildren(svg);
  return svg;
}
