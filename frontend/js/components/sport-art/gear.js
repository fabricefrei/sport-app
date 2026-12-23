// What people hold, hit and stand on in the picture on Training. The hand closes on it, it touches the ground where it
// should, and a ball is met by what hits it and always comes from and goes to the outside. The canvas arrives with the
// gear's colour, line width and round ends set (brush.js); `s` is the scene with the theme's colours.
import { TAU, beyond, clamp, disk, faint, frac, mid, noise, rad, rounded, straight, thick } from './drawing.js';
import { G, eased } from './score.js';

export const OUT = 140; // beyond the right edge of the picture

// ---- balls

// The way of a ball through one round: [percent, x, y, how high the way there bends, how much it slows down]. Moments over
// 100 belong to the next round; outside of its moments there is no ball.
export function trip(points) {
  const first = points[0][0]; const last = points[points.length - 1][0];
  return (t) => {
    let v = frac(t) * 100; if (v < first) v += 100;
    if (v > last) return null;
    let i = 0; while (i < points.length - 2 && points[i + 1][0] < v) i += 1;
    const [a, x0, y0] = points[i]; const [b, x1, y1, arc = 0, slow = 1] = points[i + 1];
    const u = 1 - (1 - clamp((v - a) / (b - a))) ** slow;
    return [x0 + (x1 - x0) * u, y0 + (y1 - y0) * u - arc * 4 * u * (1 - u)];
  };
}
// Worked out from the pose that meets the ball, when it is first needed.
export const lazily = (make) => { let value; return (t) => (value ??= make())(t); };
// The moment (in percent) between a and b at which `test` first holds.
export function momentOf(pose, a, b, test) {
  for (let i = 0; i <= 400; i += 1) { const t = a + ((b - a) * i) / 400; if (test(pose(t), t)) return t * 100; }
  return b * 100;
}
export function ball(c, s, at, r) { if (at) { c.fillStyle = s.colours.accent; disk(c, at, r); } }

// ---- in the hand

export const palm = (limb, by) => beyond(limb.e, limb.w, by);
// Something long in the near hand; `turn` = how far it is bent against the forearm.
export function inHand({ N: { e, w } }, length, turn = 0) {
  const angle = Math.atan2(w[1] - e[1], w[0] - e[0]) + rad(turn); const at = (r) => [w[0] + Math.cos(angle) * r, w[1] + Math.sin(angle) * r];
  return { w, angle, at, tip: at(length) };
}
export function racket(c, J, length, a, b) {
  const h = inHand(J, length);
  straight(c, h.w, h.at(length - a));
  c.beginPath(); c.ellipse(...h.tip, a, b, h.angle, 0, TAU); faint(c, 0.22, () => c.fill()); c.stroke();
}
export function weight(c, w, r) {
  c.beginPath(); c.arc(...w, r, 0, TAU); faint(c, 0.25, () => c.fill()); c.stroke(); disk(c, w, 2.4);
}

// ---- poles: always as long, the tip on the ground while the arm pushes, lifted on the way forward

export function withPoles(pose, length, lift) {
  const tipOf = ({ w }, u) => {
    const upright = Math.asin(Math.sqrt(Math.max(0.0004, 1 - Math.min(1, (-1 - w[1]) / length) ** 2)));
    const a = upright + rad(lift) * Math.max(0, Math.sin(TAU * u)) ** 1.5;
    return [w[0] - Math.sin(a) * length, w[1] + Math.cos(a) * length];
  };
  return eased((t) => { const J = pose(t); J.N.tip = tipOf(J.N, t); J.F.tip = tipOf(J.F, t + 0.5); return J; }, 0.025);
}
export const pole = (c, { w, tip }) => straight(c, beyond(tip, w, 3), tip);

// ---- under the feet and around the person

export function ski(c, { a }) {
  const x = a[0] + 6; const up = Math.max(0, Math.min(7, (G - a[1]) * 0.55));
  thick(c, 1.5, () => { c.beginPath(); c.moveTo(x - 33, 0.8 - up); c.lineTo(x + 30, 0.8); c.quadraticCurveTo(x + 37, 0.8, x + 40, -4); c.stroke(); });
}
export function blade(c, { k, a }) {
  const lifted = clamp((G - 1 - a[1]) / 8); const r = lifted * (Math.PI / 2 - Math.atan2(a[1] - k[1], a[0] - k[0])) * -0.55;
  const [x, y] = [a[0] + 2, a[1] + 4.6];
  thick(c, 1.5, () => straight(c, [x - 9 * Math.cos(r), y - 9 * Math.sin(r)], [x + 11 * Math.cos(r), y + 11 * Math.sin(r)]));
}
export function snowboard(c, s, J, t) {
  const [a, b] = [J.F.a, J.N.a]; const m = mid(a, b, 0.5);
  c.save(); c.translate(m[0], m[1] + 4.4); c.rotate(Math.atan2(b[1] - a[1], b[0] - a[0]));
  thick(c, 1.9, () => {
    c.beginPath(); c.moveTo(-36, -4.4); c.quadraticCurveTo(-30, 0, -21, 0); c.lineTo(21, 0); c.quadraticCurveTo(30, 0, 36, -4.4); c.stroke();
  });
  c.restore();
  c.fillStyle = s.colours.partner; // snow
  for (let i = 0; i < 9; i += 1) {
    const u = frac(t * 3 + i / 9);
    faint(c, 0.8 * (1 - u) * Math.min(1, u * 6), () => disk(c, [m[0] - 28 - u * 38, m[1] + 3 - Math.sin(u * 2.6) * (7 + 9 * noise(i * 3.3))], 0.7 + 1.3 * noise(i * 1.7)));
  }
}
export function waterLines(c, t, y) {
  for (const [down, share, half] of [[0, 0.9, 84], [5.4, 0.45, 62]]) {
    faint(c, share, () => {
      c.beginPath();
      for (let x = -half; x <= half; x += 6) c.lineTo(x, y + down + Math.sin(x / 11 - TAU * t * 2 + down) * 1.3);
      c.stroke();
    });
  }
}
export function hull(c, points) { // from the bow along the deck, then round below: [x, y] and [control x, y, x, y]
  c.beginPath(); points.forEach((q, i) => (!i ? c.moveTo(...q) : q.length > 2 ? c.quadraticCurveTo(...q) : c.lineTo(...q))); c.stroke();
}
export function backpack(c, J) {
  const m = mid(J.hip, J.neck, 0.6); const [co, si] = [Math.cos(rad(J.lean)), Math.sin(rad(J.lean))];
  const outline = [[-6, -14], [-13, -17.4], [-19, -13], [-20, 0], [-18, 11], [-11, 13], [-5, 11]];
  c.beginPath(); rounded(c, outline.map(([x, y]) => [m[0] + x * co - y * si, m[1] + x * si + y * co])); c.stroke();
}

export const CRANK = [-4, -20]; const WHEEL = 21;
export function bike(c, s, J) {
  const spin = (s.way / WHEEL) * 0.9; c.lineWidth = 2.3;
  for (const x of [-33, 34]) {
    c.beginPath(); c.arc(x, -21, 19.6, 0, TAU); c.moveTo(x, -21); c.lineTo(x + Math.cos(spin) * 19, -21 + Math.sin(spin) * 19); c.stroke();
  }
  straight(c, [-33, -21], CRANK, [21.5, -54], [-14.5, -54], [-33, -21]);
  straight(c, CRANK, [-17, -62]); straight(c, [34, -21], [20.5, -60], [30, -61.5]);
  straight(c, [-23, -63], [-10, -62.5]); straight(c, J.F.pedal, J.N.pedal);
}
export function barbell(c, [x, y]) {
  c.lineWidth = 2.4; straight(c, [x - 60, y], [x + 60, y]);
  for (const [d, h] of [[44, 17], [51, 11]]) for (const q of [-d, d]) straight(c, [x + q, y - h], [x + q, y + h]);
}
export function hammock(c) { // between its two posts
  for (const q of [-1, 1]) { straight(c, [q * 78, 1], [q * 78, -62]); straight(c, [q * 76, -56], [q * 50, -36]); }
  c.beginPath(); c.moveTo(-52, -37); c.quadraticCurveTo(0, 8, 52, -37); c.stroke();
}
