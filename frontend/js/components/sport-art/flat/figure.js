// The person of the flat landscape, as simple as it gets: a round head, one soft shape per limb, whole areas of colour. No
// face, no fingers, no folds. Man and woman differ in build, hair and clothes (shorts and T-shirt, or long tights).
import { TAU, clamp, from, mid, rad } from '../drawing.js';
import { chains } from '../score.js';

const HEAD = 8.1;
// Half the width of each part, as [bone, width]: 0 = the first joint of the limb, 1 the second, 2 its end.
export const SIZES = {
  man: {
    leg: [[0, 7.2], [1, 4.7], [1.3, 4.5], [2, 2.8]], trousers: [[0, 7.6], [1, 6.6]], arm: [[0, 4.2], [1, 3.2], [2, 2.8]],
    trunk: [[0, 6.9], [1.5, 7.2], [2.4, 7.6], [3, 4.9]], shoulders: 11.4, waist: 8.2, hips: 8, sleeve: 0.58,
  },
  woman: {
    leg: [[0, 7.4], [1, 4.3], [1.3, 4.2], [2, 2.5]], trousers: [[0, 7.6], [1, 4.5], [1.3, 4.4], [2, 2.9]], arm: [[0, 3.6], [1, 2.8], [2, 2.5]],
    trunk: [[0, 7], [0.9, 5.5], [1.8, 6.3], [2.4, 6.5], [3, 4.2]], shoulders: 9.8, waist: 6.4, hips: 8.4, sleeve: 0.36,
  },
};
export const sizeOf = (woman) => (woman ? SIZES.woman : SIZES.man);

// ---- one soft shape around a chain of joints

// A place on the chain; u counts the bones, the joints are rounded off by r.
function onChain(points, u, r) {
  const n = points.length - 1; const v = Math.max(0, Math.min(n, u)); const j = Math.round(v); const d = v - j;
  if (j > 0 && j < n && Math.abs(d) < r) {
    const q = (d + r) / (2 * r); const a = mid(points[j], points[j - 1], r); const b = mid(points[j], points[j + 1], r);
    return mid(mid(a, points[j], q), mid(points[j], b, q), q);
  }
  const i = Math.min(n - 1, Math.floor(v)); return mid(points[i], points[i + 1], v - i);
}
function widthAt(widths, u) {
  let i = 0; while (i < widths.length - 2 && widths[i + 1][0] < u) i += 1;
  const [a, x] = widths[i]; const [b, y] = widths[i + 1]; return x + (y - x) * clamp((u - a) / (b - a));
}
// `start` and `end` say which part of the chain, `more` makes it wider all along. `cut` = 'start' or 'end': cut off straight
// there, the hem of a sleeve. `stub` = how much the limb points towards us (0 to 1): its hem then changes gently from a
// straight edge into a round one.
export function tube(c, points, widths, { start = 0, end = points.length - 1, r = 0.2, more = 0, cut, stub } = {}) {
  const n = Math.max(5, Math.round((end - start) * (stub === undefined ? 11 : 26)));
  const line = Array.from({ length: n + 1 }, (_, i) => { const u = start + ((end - start) * i) / n; return [...onChain(points, u, r), widthAt(widths, u) + more]; });
  const hem = cut === 'start' ? line[0] : line[n]; const right = []; const left = [];
  c.beginPath();
  line.forEach(([x, y, w], i) => {
    const [ax, ay] = line[Math.max(0, i - 1)]; const [bx, by] = line[Math.min(n, i + 1)]; const d = Math.hypot(bx - ax, by - ay) || 1;
    const [sx, sy] = [(-(by - ay) / d) * w, ((bx - ax) / d) * w]; right.unshift([x + sx, y + sy]); left.push([x - sx, y - sy]);
    const toHem = cut ? Math.hypot(x - hem[0], y - hem[1]) : 1e3;
    const round = stub === undefined ? (toHem < w ? 0 : w) : Math.min(w, Math.max(toHem, w * stub * stub));
    if (round > 0.05) { c.moveTo(x + round, y); c.arc(x, y, round, 0, TAU); }
  });
  [...left, ...right].forEach((q, i) => (i ? c.lineTo(...q) : c.moveTo(...q))); c.closePath(); c.fill();
}

// ---- parts

function shoe(c, [x, y], tilt = 0, long = 1) { // half a drop with a flat sole
  c.save(); c.translate(x, y); c.rotate(rad(tilt)); c.scale(long, 1); c.beginPath(); c.moveTo(-3.4, -2.4); c.lineTo(2.6, -2.4);
  c.quadraticCurveTo(5, 1.2, 9.4, 2); c.quadraticCurveTo(11.4, 4.8, 8.6, 4.8); c.lineTo(-2.6, 4.8); c.quadraticCurveTo(-4.2, 4.8, -4, 2.8);
  c.closePath(); c.fill(); c.restore();
}
// A round shape with the hair, a hat, a bathing cap or a helmet on it. `swing` moves the ponytail.
function headShape(c, [x, y], tilt, k, { woman, front, swing = 0, helmet, hat, cap, bun }) {
  const R = HEAD; c.save(); c.translate(x, y); c.rotate(rad(tilt));
  if (woman && !cap) {
    c.fillStyle = k.hair;
    if (front) { c.beginPath(); c.arc(0, -R - 2, 3.7, 0, TAU); c.fill(); } else if (bun) { c.beginPath(); c.arc(-R * 0.75, -R * 0.75, 3.9, 0, TAU); c.fill(); } else {
      const root = helmet || hat ? 1 : -2.6; const back = -R * 0.8;
      tube(c, [[back, root], [back - 6.4, root + 1.6 - swing * 1.6], [back - 9.4 - swing, root + 10.4 - swing * 4]], [[0, 2.4], [0.8, 3.3], [2, 0.9]], { r: 0.5 });
    }
  }
  c.fillStyle = k.skin; c.beginPath(); c.ellipse(0, 0, R * 0.95, R * 1.08, 0, 0, TAU); c.fill();
  const cover = (colour, edge) => { // what lies on the head on one side of an edge
    c.save(); c.beginPath(); edge(); c.clip(); c.fillStyle = colour; c.beginPath(); c.ellipse(-0.2, -0.3, R * 1.05, R * 1.16, 0, 0, TAU); c.fill(); c.restore();
  };
  if (front) {
    cover(k.hair, () => {
      c.moveTo(-20, 0.6); c.quadraticCurveTo(-R * 0.72, -1, -R * 0.5, -4.2); c.quadraticCurveTo(0, woman ? -5.8 : -3.6, R * 0.5, -4.2);
      c.quadraticCurveTo(R * 0.72, -1, 20, 0.6); c.lineTo(20, -20); c.lineTo(-20, -20);
    });
  } else if (helmet || hat) {
    cover(k.hair, () => { c.moveTo(0, -8); c.quadraticCurveTo(-1.6, -1, -3.4, 5); c.lineTo(-6, 20); c.lineTo(-20, 20); c.lineTo(-20, -20); });
  } else if (!cap) {
    cover(k.hair, () => { c.moveTo(20, -7); c.lineTo(5, -4.6); c.quadraticCurveTo(-1, -2.2, -3.4, 5); c.lineTo(-6, 20); c.lineTo(-20, 20); c.lineTo(-20, -20); c.lineTo(20, -20); });
  }
  if (helmet) {
    c.fillStyle = k.pop; c.beginPath(); c.moveTo(R + 1.4, -2.6); c.bezierCurveTo(R + 1, -13.4, -R - 1, -13.8, -R - 3.4, -2); c.quadraticCurveTo(0, -4.4, R + 1.4, -2.6); c.fill();
  } else if (hat || cap) cover(k.pop, () => { c.moveTo(20, -3.4); c.lineTo(-20, cap ? 5 : 1.4); c.lineTo(-20, -20); c.lineTo(20, -20); });
  c.restore();
}

// ---- from the side

// The far limbs, what stands between the legs (a bicycle, a bench), the head, the near leg, the body, the near arm.
// J: a pose of score.js, plus face = how far the head is tilted, p = how far a foot is tilted, s2 = a shoulder that turns
// with the arm, hat / helmet / cap / pack / swim = what the person wears.
export function fromTheSide(c, J, p, { woman, phase = 0 }, between) {
  const S = sizeOf(woman); const { near, far } = p; const { swim } = J; const long = J.hat || (woman && !swim);
  const { spine } = chains(J); const lean = J.lean ?? 0;
  const trunk = (colour, o) => { c.fillStyle = colour; tube(c, spine, S.trunk, { r: 0.5, ...o }); };
  const leg = (l, k) => {
    const bones = [J.hip, l.k, l.a]; if (!long) { c.fillStyle = k.skin; tube(c, bones, S.leg); }
    if (swim) { tube(c, [l.a, from(l.a, 90 - l.p, 9)], [[0, 2.6], [1, 1.4]]); return; }
    c.fillStyle = k.legs; tube(c, bones, long ? SIZES.woman.trousers : S.trousers, { end: long ? 1.9 : 0.62, cut: 'end' });
    c.fillStyle = k.shoe; shoe(c, l.a, l.p);
  };
  const arm = (l, k) => {
    const bones = [l.s2 ?? J.neck, l.e, l.w]; if (!J.hat) { c.fillStyle = k.skin; tube(c, bones, S.arm); }
    if (!swim) { c.fillStyle = k.shirt; tube(c, bones, S.arm, { end: J.hat ? 1.92 : S.sleeve, more: J.hat ? 0.6 : 1, cut: 'end' }); }
  };
  const [nearLeg, farLeg] = J.swapLegs ? [J.F, J.N] : [J.N, J.F];
  arm(J.F, far); leg(farLeg, far); between?.();
  c.fillStyle = near.skin; tube(c, [J.neck, mid(J.neck, J.head, 0.75)], [[0, 3.9], [1, 3.2]]);
  if (J.pack) { c.save(); c.translate(...mid(J.hip, J.neck, 0.62)); c.rotate(rad(lean)); c.fillStyle = p.pop; c.beginPath(); c.roundRect(-19, -17, 15, 29, 6); c.fill(); c.restore(); }
  headShape(c, J.head, J.face ?? lean * 0.35, near, { ...J, woman, front: false, swing: J.sway ?? Math.sin(TAU * phase) * 0.5 });
  if (swim) {
    trunk(woman ? near.shirt : near.skin); leg(nearLeg, near);
    if (!woman) { trunk(near.legs, { end: 0.5, more: 0.5, cut: 'end' }); tube(c, [J.hip, nearLeg.k, nearLeg.a], S.leg, { end: 0.34, more: 0.7, cut: 'end' }); }
  } else { leg(nearLeg, near); trunk(near.shirt, { start: 0.1, more: 0.5, cut: 'start' }); }
  arm(J.N, near);
}

// ---- from the front

// J: { hip, chest, head, wide = how far the shoulders are turned to us, L, R: { h, k, a, s, e, w } }.
export function fromTheFront(c, J, p, { woman }) {
  const S = sizeOf(woman); const k = p.near; const { hip: [hx, hy], chest: [cx, cy], wide = 1 } = J; const sides = [[J.L, -1], [J.R, 1]];
  for (const [l, d] of sides) {
    const bones = [l.h, l.k, l.a]; if (!woman) { c.fillStyle = k.skin; tube(c, bones, S.leg, { more: -0.8 }); }
    c.fillStyle = k.legs; tube(c, bones, S.trousers, { end: woman ? 1.9 : 0.62, more: -0.7, cut: 'end' });
    c.fillStyle = k.shoe; c.save(); c.translate(...l.a); c.scale(d, 1); shoe(c, [0, 0], 0, 0.72); c.restore();
  }
  c.fillStyle = k.legs; c.beginPath(); c.roundRect(hx - S.hips - 1.2, hy - 7, S.hips * 2 + 2.4, 13, 6); c.fill();
  c.fillStyle = k.skin; tube(c, [[cx, cy + 1], [J.head[0], J.head[1] + 4]], [[0, 4.2], [1, 3.5]]);
  const middle = [cx + (hx - cx) * 0.6, cy + (hy - cy) * 0.64];
  const [left, right] = [[J.L.s, -1], [J.R.s, 1]].map(([s, d]) => ({
    neck: [cx + d * 4.4, cy - 4.4], shoulder: [cx + d * S.shoulders * wide, s[1] - 2.6], pit: [cx + d * (S.shoulders * wide - 0.6), cy + 9],
    waist: [middle[0] + d * S.waist, middle[1]], hem: [hx + d * (S.hips + 0.6), hy + 0.6],
  }));
  c.fillStyle = k.shirt; c.beginPath(); c.moveTo(...left.neck); c.quadraticCurveTo(cx, cy - 2.6, ...right.neck);
  c.quadraticCurveTo(right.shoulder[0], right.shoulder[1] - 1, ...mid(right.shoulder, right.pit, 0.4)); downTheSide(c, right, left);
  c.quadraticCurveTo(left.shoulder[0], left.shoulder[1] - 1, ...left.neck); c.fill();
  headShape(c, J.head, 0, k, { woman, front: true });
  for (const [l, d] of sides) {
    const bones = [[l.s[0] - d * (woman ? 3 : 1.8), l.s[1] + 0.8], l.e, l.w];
    c.fillStyle = k.skin; tube(c, bones, S.arm); c.fillStyle = k.shirt; tube(c, bones, S.arm, { end: S.sleeve, more: 0.9, cut: 'end' });
  }
}
// The shirt from the right shoulder down, along the hem and up on the left; also for the figure in space.
export function downTheSide(c, right, left) {
  c.quadraticCurveTo(...right.pit, ...mid(right.pit, right.waist, 0.7)); c.quadraticCurveTo(...right.waist, ...right.hem); c.lineTo(...left.hem);
  c.quadraticCurveTo(...left.waist, ...mid(left.pit, left.waist, 0.7)); c.quadraticCurveTo(...left.pit, ...mid(left.shoulder, left.pit, 0.4));
}

// ---- in the hammock

const LEG = { k: [23, -46], a: [43, -37], p: -62 };
const LYING = {
  hip: [6, -26], neck: [-20, -35], head: [-33, -41], lean: -70, face: -58,
  N: { ...LEG, e: [-6, -31], w: [8, -34] }, F: { k: [18, -44], a: [36, -34], p: -62, e: [-38, -29], w: [-42, -41] },
};
export function hammock(c, p, { woman, time }) {
  const sway = Math.sin(time * 1.15) * 3.4;
  for (const q of [-1, 1]) {
    c.fillStyle = p.land(0.5); c.beginPath(); c.roundRect(q * 78 - 3, -72, 6, 73, 2); c.fill();
    c.fillStyle = p.land(0.36); c.beginPath(); c.ellipse(q * 80, -92, 27, 33, 0, 0, TAU); c.fill();
    c.fillStyle = p.land(0.42); c.beginPath(); c.ellipse(q * 86, -84, 15, 20, 0, 0, TAU); c.fill();
  }
  c.save(); c.translate(sway, Math.abs(sway) * -0.2);
  c.strokeStyle = p.gear; c.lineWidth = 1.6; c.beginPath(); c.moveTo(-76 - sway, -56); c.lineTo(-50, -36); c.moveTo(76 - sway, -56); c.lineTo(50, -36); c.stroke();
  fromTheSide(c, LYING, p, { woman });
  const cloth = () => { c.beginPath(); c.moveTo(-52, -37); c.quadraticCurveTo(0, 8, 52, -37); c.quadraticCurveTo(0, -16, -52, -37); };
  c.fillStyle = p.popFar; cloth(); c.fill(); c.clip(); c.translate(0, -3); c.fillStyle = p.pop; cloth(); c.fill();
  c.restore();
}
