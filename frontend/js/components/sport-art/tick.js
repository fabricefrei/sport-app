// The finished day (the owner's pick of 2026-12-29 from a board of eleven scenes): the person takes a big brush and paints a
// tick into the landscape, short stroke down, long stroke up, then stands beside it. A story that plays once and stays
// (`once`, stage.js). Written looking to the right like every movement; `turned` in the lists of movements mirrors it, so
// the person stands on the right of the tick and it reads the right way round.
import { coarse } from './brush.js';
import { clamp, clearOn, curve, ease, even, frac, mid, noise, soften } from './drawing.js';
import { G, armTo, bend, moved } from './score.js';

// Seconds: the person comes first; the tick; everything has come to rest; the old tick is gone and it could begin anew.
const LEAD = 0.9; const BEGINS = LEAD + 1.5; const ENDS = LEAD + 3.05; const RESTS = LEAD + 5.2; const SECONDS = RESTS + 0.7;
export const TICK = { seconds: SECONDS, rest: RESTS / SECONDS, once: true, turned: true };

const TICK_LINE = [[102, -64], [93, -51], [82, -31], [78, -27], [71, -42], [54, -78], [28, -120]];
const CORNER = 0.36; // so much of the line is the short stroke
const POINTS = 200; const WAY = even(curve(soften(TICK_LINE, 1), 4), POINTS);
function painted(t) { // how much of the tick is there
  const u = clamp((t - BEGINS) / (ENDS - BEGINS)); if (u < 0.42) return CORNER * ease(u / 0.42);
  const v = clamp((u - 0.42) / 0.58); return CORNER + (1 - CORNER) * (1 - (1 - v) ** 1.7) * ease(v * 2.9);
}

// The hand that paints follows the brush, so the near arm written here does not matter.
const body = moved([
  [0, [0, -58.5], 2, [10, G], [-10, G], [40, 60], [-16, -4]],
  [14, [4, -56], 12, [13, G], [-11, G], [40, 60], [-34, -14]],
  [26, [8, -52.5], 24, [15, G], [-12, G], [40, 60], [-52, -30]],
  [38, [6, -54], 14, [14, G], [-12, G], [40, 60], [-46, -26]],
  [50, [-2, -58.5], -6, [12, G], [-10, G], [40, 60], [-30, -14]],
  [68, [-1, -59.8], -3, [10, G], [-9, G], [40, 60], [-10, 0]],
  [92, [-1, -59.8], -3, [10, G], [-9, G], [40, 60], [-9, 2]],
], { soft: 0.036, late: 0.6, look: 0.7 });
const bodyAt = (t) => { const at = (v) => 0.02 + 0.88 * clamp((v - LEAD) / 6); return t < RESTS ? at(t) : at(RESTS) + (1.02 - at(RESTS)) * ease((t - RESTS) / (SECONDS - RESTS)); };

const BRUSH = 52; const REACH = 29; const DOWN = [40, -7]; // how long the brush is, how far the hand reaches, where the brush rests
function tipAt(t) {
  const on = WAY[Math.round(painted(t) * POINTS)];
  if (t < BEGINS) {
    const u = ease((t - LEAD - 0.2) / 1.1); const lifted = mid(DOWN, [105, -72], u); lifted[1] -= 24 * Math.sin(u * Math.PI);
    return mid(lifted, on, ease((t - BEGINS + 0.4) / 0.4));
  }
  const u = ease((t - ENDS - 0.2) / 1.6); const tip = mid(on, DOWN, u); tip[0] += 22 * Math.sin(u * Math.PI); return tip;
}

// Drops from a place on the brush's way: they fly, fall and dry on the ground. at = seconds since they left.
function drops(c, at, [x0, y0], { many, wide, up, push = 0, size, seed, long }) {
  if (at <= 0) return;
  for (let i = 0; i < many; i += 1) {
    const n = (q) => noise(seed + i * 3.3 + q); const u = Math.min(1, at / (long * (0.7 + 0.6 * n(1)))); const rise = up * (0.35 + 0.65 * n(2)); const fall = 2 + 4 * n(5) - y0;
    const speed = 2 * rise + 2 * Math.sqrt(rise * rise + rise * fall); const x = x0 + ((i / (many - 1) - 0.5) * 2 + 0.3 * (n(3) - 0.5)) * wide * u - push * u;
    const r = (0.8 + 1.9 * n(4)) * size; const dry = u >= 1 ? [1.5, 0.55] : [1, 1];
    c.beginPath(); c.ellipse(x, y0 - speed * u + (fall + speed) * u * u, r * dry[0], r * dry[1], 0, 0, Math.PI * 2); c.fill();
  }
}

// `stroke(c, share, colour)` paints the tick up to `share`, `colourOf(s)` says in which colour.
const signing = (stroke, colourOf) => (phase) => {
  const t = frac(phase) * SECONDS; const J = body(bodyAt(t)); const tip = tipAt(t); const hand = bend(J.neck, tip, REACH, BRUSH, 1); armTo(J, true, hand, 1);
  const d = [tip[0] - hand[0], tip[1] - hand[1]]; const n = Math.hypot(...d); const [dx, dy] = [d[0] / n, d[1] / n];
  const at = (r, side = 0) => [hand[0] + dx * r - dy * side, hand[1] + dy * r + dx * side]; // a place on the brush
  return Object.assign(J, {
    grip: [3, 7],
    behind(c, s) {
      if (t < BEGINS) return;
      const colour = colourOf(s); c.save(); c.globalAlpha *= 1 - ease((t - RESTS) / (SECONDS - RESTS)); stroke(c, painted(t), colour); c.fillStyle = colour;
      drops(c, t - BEGINS - 0.62, [80, -28], { many: 6, wide: 15, up: 9, size: 0.8, seed: 5, long: 0.75 });
      drops(c, t - ENDS + 0.12, [28, -120], { many: 7, wide: 15, up: 8, push: 38, size: 0.75, seed: 40, long: 0.95 }); c.restore();
    },
    before(c, s) {
      const line = (a, b, wide) => { c.lineWidth = wide; c.beginPath(); c.moveTo(...at(a)); c.lineTo(...at(b)); c.stroke(); };
      line(-9, n - 17, 2.4); line(n - 19, n - 15, 5); c.fillStyle = colourOf(s);
      c.beginPath(); c.moveTo(...at(n - 15, 2.6)); c.bezierCurveTo(...at(n - 9, 6), ...at(n - 3, 2.6), ...at(n + 1)); c.bezierCurveTo(...at(n - 3, -2.6), ...at(n - 9, -6), ...at(n - 15, -2.6)); c.closePath(); c.fill();
    },
  });
};

// With a dry brush in the ink landscape: heavy at the corner, bristle by bristle at the end.
const inkWidth = (u) => (u < CORNER ? 3.4 + 3.6 * Math.sin((u / CORNER) * 1.9) : 6.8 - 3.6 * ((u - CORNER) / (1 - CORNER)) ** 1.2);
export const tickInInk = signing(
  (c, share, colour) => coarse({ c, x: 0, ground: 0, k: 1 }, TICK_LINE, inkWidth, colour, share, { wet: 0.52, dry: 1.25, hairs: 15, seed: 8, soft: 1, steps: 60 }),
  ({ colours: { dark, partner, paper } }) => (dark ? partner : clearOn(paper, partner, 3.2)), // it says that the day is done
);
// One even stroke in the flat landscape.
export const tickInColour = signing((c, share, colour) => {
  c.strokeStyle = colour; c.lineWidth = 12; c.beginPath(); WAY.slice(0, Math.round(share * POINTS) + 1).forEach((q) => c.lineTo(...q)); c.stroke();
}, ({ p }) => (p.dark ? p.pop : clearOn(p.paper, p.pop, 3.2)));
