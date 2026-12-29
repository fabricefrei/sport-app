// The brush of the ink landscape (ink/) and the person it paints: one thin stroke from the hand over the back to the toe.
// Everything is painted anew in every picture; what looks like chance comes from fixed numbers (noise), so that it stays
// the same from one picture to the next.
import { beside, blob, clamp, covered, curve, ease, even, frac, longer, mid, mix, noise, rounder, soften } from './drawing.js';
import { chains } from './score.js';

export const newCanvas = () => (globalThis.document ? document.createElement('canvas') : new OffscreenCanvas(1, 1)); // in a worker there is no document

// ---- strokes

// How much of a stroke is on the paper at t: begun at `start`, painted within `seconds`, quick first, then slower.
const painted = (t, start, seconds) => { const v = clamp((t - start) / seconds); return ease(v) * 0.6 + (1 - (1 - v) ** 2) * 0.4; };
// A knee or an elbow as a soft bow, `pull` = how close the line comes to the joint.
const bowed = ([a, joint, b], pull) => [a, mid(mid(a, b, 0.5), joint, pull), b];

// A coarse brush along a line, bristle by bristle: full of ink up to `wet`, then more and more bristles lift off the paper.
// `width(u)` is half the width at u (0 to 1); `share` how much of the stroke is painted yet; `steps` fewer for something small.
// `joints` is for a line that turns sharply, a body: how far its turns are rounded.
export function coarse(s, line, width, colour, share, { wet, dry = 1.05, hairs, seed, soft = 2, steps = 48, joints = 0 }) {
  if (share < 0.04) return;
  const { c, k } = s; const n = steps;
  const fine = joints ? 3 : 1; // points for each step: a turn needs more
  const flowing = even(curve(soften(line, soft), 4), n * fine);
  const way = (joints ? rounder(flowing, joints) : flowing).map(([x, y]) => [s.x + x * k, s.ground + y * k]);
  const begin = (u) => Math.sqrt(1 - (1 - Math.min(1, u / 0.06)) ** 2) * 0.8 + 0.2; const wide = (u) => width(u) * begin(u) * k;
  const rough = (u, q) => 1 + ease(u * 6) * (0.06 * Math.sin(u * 13 + seed * 5 + q) + 0.03 * Math.sin(u * 37 + seed + q * 3));
  const [one, other] = [beside(way, (u) => wide(u) * rough(u, 0)), beside(way, (u) => -wide(u) * rough(u, 2))];
  Object.assign(c, { fillStyle: colour, strokeStyle: colour, lineCap: 'round', lineJoin: 'round' });

  const last = Math.floor(n * share); const full = Math.min(last, Math.round(n * wet));
  if (joints && full > 1) {
    c.beginPath(); covered(c, way.slice(0, full * fine + 1), (i) => { const u = i / (n * fine); return (wide(u) * (rough(u, 0) + rough(u, 2))) / 2; }); c.fill();
  } else if (full > 1) { c.beginPath(); blob(c, [...one.slice(0, full + 1), ...other.slice(0, full + 1).reverse()]); c.fill(); }
  // The bristles, in short sections, because the stroke gets thinner along its way.
  const SECTION = 4; const sections = Array.from({ length: Math.ceil(n / SECTION) }, () => []);
  for (let h = 0; h < hairs; h += 1) {
    const at = clamp((h + 0.5) / hairs + ((noise(seed + h * 3.1) - 0.5) * 0.5) / hairs); const rim = Math.abs(at - 0.5) * 2;
    // In a body the outer bristles follow the outline exactly: beyond it or short of it there would be a step.
    const outer = h === 0 ? 0 : h === hairs - 1 ? 1 : at; const q = joints ? (0.65 + outer * (hairs - 1.3)) / hairs : at;
    const load = 0.55 + 0.75 * noise(seed * 2 + h * 7.3) - 0.22 * rim ** 3; const past = noise(seed + h * 1.9) * 5;
    for (let i = Math.max(0, full - (joints ? 1 : 5)); i < last; i += 1) {
      const u = i / n; const spent = clamp((u - wet) / (dry - wet)) / load;
      const lifted = spent > 0.12 && noise(seed + h * 9.1 + Math.floor((i + past) / 5) * 1.37) < spent * 0.92 - 0.08;
      if (lifted && u > 0.8) break;
      for (let j = i * fine; !lifted && j < (i + 1) * fine; j += 1) sections[Math.floor(i / SECTION)].push([mid(one[j], other[j], q), mid(one[j + 1], other[j + 1], q)]);
    }
  }
  sections.forEach((bits, i) => {
    if (!bits.length) return;
    c.lineWidth = Math.max(0.4, ((wide((i * SECTION + SECTION / 2) / n) * 2) / hairs) * 1.3); c.beginPath();
    let end = null;
    for (const [a, b] of bits) { if (!end || end[0] !== a[0] || end[1] !== a[1]) c.moveTo(...a); c.lineTo(...b); end = b; }
    c.stroke();
  });
}

// ---- the person

// The joints now; free hands and feet (`trail`: arms, legs) follow the body a little later.
function bodyNow({ info, phase }, J) {
  const C = chains(J); const [arms, legs] = info.trail ?? [0, 0]; const d = [C.head[0] - C.up[0], C.head[1] - C.up[1]]; const n = Math.hypot(...d) || 1;
  const body = { legs: C.legs, arms: C.arms.map((l) => l.slice(-3)), spine: C.spine, head: C.head, up: C.up, away: [d[0] / n, d[1] / n] };
  if (!arms && !legs) return body;
  const [soon, late] = [0.05, 0.1].map((s) => chains(info.pose(frac(phase - s / Math.max(0.9, info.seconds)))));
  const trail = (line, l1, l2, share) => line.map((q, i) => {
    const v = i / (line.length - 1); if (v < 0.5) return mid(q, l1[i], share * v * 2);
    return mid(mid(q, l1[i], share), mid(q, l2[i], share), v * 2 - 1);
  });
  body.legs = C.legs.map((l, i) => trail(l, soon.legs[i], late.legs[i], legs));
  body.arms = body.arms.map((l, i) => trail(l, soon.arms[i].slice(-3), late.arms[i].slice(-3), arms));
  body.head = mid(C.head, soon.head, 0.7 * legs);
  return body;
}

const JOINTS = 3; // shoulders, elbows, hips and knees are soft bows, never corners (the owner, 2026-12-24)
function paintBody(s, J, B, t, { ink, wash }) {
  const [near, far] = J.reach ?? [21, 17]; const [grip, gripFar] = J.grip ?? [8, 6]; const pull = J.knees ?? 0.6;
  const back = [...B.spine].reverse().slice(1, -1); const neck = (by) => [B.up[0] + B.away[0] * by, B.up[1] + B.away[1] * by];
  const swing = (side, arm, elbow, by, leg) => [
    ...longer(bowed(B.arms[side], elbow), arm).reverse().slice(0, -1), neck(by), ...back, ...longer(bowed(B.legs[side], pull), leg),
  ];
  // Only a breath of the far side (`far` = more of it, where the other arm or leg says what is going on), then the one stroke, then the head: a short dab, never a ball.
  coarse(s, swing(1, gripFar, 0.9, 2, far), (u) => (J.far ?? 1) * (0.4 + 2.5 * Math.sin(Math.min(1, u * 1.05) * Math.PI) ** 0.7), wash, painted(t, 0.75, 0.5),
    { wet: 0.4, dry: J.far ? 1.5 : 0.95, hairs: 8, seed: 5, joints: JOINTS });
  const pressure = (u) => (u < 0.24 ? 0.5 + 2.905 * ease(u / 0.24) : 0.35 + 4.5 * Math.sin(0.78 + ((u - 0.24) / 0.76) * 2.36) ** 1.1);
  coarse(s, swing(0, grip, 0.92, 2.5, near), pressure, ink, painted(t, 1.05, 0.85), { wet: 0.36, hairs: 12, seed: 13, soft: 3, joints: JOINTS });
  const r = 5.3; const [[x, y], [vx, vy]] = [B.head, B.away];
  const dab = [[x - vx * r * 0.7 - vy * r * 0.35, y - vy * r * 0.7 + vx * r * 0.35], [x + vx * 0.1, y], [x + vx * r * 0.75 + vy * r * 0.3, y + vy * r * 0.75 - vx * r * 0.3]];
  coarse(s, dab, (u) => r * (0.42 + 0.6 * Math.sin(Math.min(1, u * 0.86 + 0.12) * Math.PI)), ink, painted(t, 1.9, 0.22), { wet: 0.8, dry: 1.3, hairs: 12, seed: 31, soft: 1 });
}

// What the person holds or stands on, behind or before the person.
function paintGear(s, draw, colour, t) {
  if (!draw || t < 0.7) return;
  const { c, k } = s; c.save(); c.globalAlpha = ease((t - 0.7) / 0.6); c.translate(s.x, s.ground); c.scale(k, k);
  Object.assign(c, { fillStyle: colour, strokeStyle: colour, lineWidth: 1.6 / k, lineCap: 'round', lineJoin: 'round' });
  draw(c, s); c.restore();
}

// The whole person at s.phase in the movement, painted within the first two seconds of s.time. `bare` leaves out the gear;
// a movement that is `turned` looks to the left.
export function paintPerson(s, { bare } = {}) {
  const { dark, accent, from, paper } = s.colours; const J = s.info.pose(frac(s.phase));
  const gear = dark ? mix(accent, '#ffffff', 0.7) : mix(accent, paper, 0.85);
  s.c.save(); if (s.info.turned) { s.c.translate(2 * s.x, 0); s.c.scale(-1, 1); }
  if (!bare) paintGear(s, J.behind, gear, s.time);
  paintBody(s, J, bodyNow(s, J), s.time, { ink: dark ? '#F4F0FA' : mix(accent, '#0d0a14', 0.2), wash: dark ? mix(accent, from, 0.6) : mix(accent, paper, 0.62) });
  if (!bare) paintGear(s, J.before, gear, s.time);
  s.c.restore();
}
