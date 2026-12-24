// Climbing and the winter sports of the picture on Training (2026-12-24). The way poses are written is explained in score.js.
import { TAU, clamp, disk, ease, faint, frac, from, mid, mix, noise, rad, straight, thick } from './drawing.js';
import { FORE, G, SHIN, THIGH, TORSO, UPPER, bend, chainOf, dressed, eased, headOn, moved } from './score.js';
import { withPoles } from './gear.js';

// ---- climbing, seen from the side at the edge of a rock (ink/rock.js): one hand reaches, the other foot steps up, then the
// legs push the body up. The rock goes down at the same speed all the time.

export const RISE = 32; // how much higher after one round
export const ROCK = 25; // the edge of the rock
export const HIP = 62; // the height of the hip on the picture
// Rises by 1 a round, only within the time w after a.
const step = (t, a, w) => Math.floor(t - a) + ease(frac(t - a) / w);
// How far the body is ahead of the evenly passing rock.
const push = (t) => 0.5 * (step(t, -0.04, 0.3) + step(t, 0.46, 0.3)) - t - 0.25;

function climbing(t) {
  const y = (rounds) => -HIP - RISE * (rounds - t); const swing = Math.cos(TAU * 2 * (t + 0.01));
  const hip = [ROCK - 21 - 5 * swing, -HIP - RISE * 0.8 * push(t)]; const lean = 6 + 7 * swing; const neck = from(hip, 180 - lean, TORSO);
  const limb = (later) => {
    const off = (a, w) => Math.sin(Math.PI * clamp(frac(t + later - a) / w)); // away from the rock on the way to the next hold
    const hand = [ROCK - 1.5 - 9 * off(0.08, 0.2), y(step(t + later, 0.08, 0.2) - later + 1.31)];
    const a = [ROCK - 3 - 11 * off(0.3, 0.17), y(step(t + later, 0.3, 0.17) - later - 1.39)];
    return { k: bend(hip, a, THIGH, SHIN, -1), a, e: bend(neck, hand, UPPER, FORE, 1), w: hand };
  };
  const [N, F] = [limb(0), limb(0.5)]; const head = from(neck, 184 - lean * 0.4, 14.5);
  const back = [0.35, 0.7].map((u) => { const [x, z] = mid(hip, neck, u); return [x - 1.6, z]; });
  return { hip, neck, head, N, F, lean, chain: chainOf(hip, neck, head, N, F, back) };
}
const climb = dressed(eased(climbing, 0.02), (J, t) => ({
  knees: 1, far: 1.7, reach: [7, 6], grip: [2.5, 2.5],
  before: (c) => { // the rope hangs down from the hip
    const [x, y] = J.hip; const swing = 3 * Math.sin(TAU * (t - 0.1));
    thick(c, 0.8, () => { c.beginPath(); c.moveTo(x + 3, y + 1); c.bezierCurveTo(x + 9, y + 26, x - 20 + swing, y + 38, x - 17 + swing, 30); c.stroke(); });
  },
}));

// ---- in the snow

export const snowOf = ({ dark, from: ground, paper }) => (dark ? mix('#ffffff', ground, 0.5) : mix('#ffffff', paper, 0.82));
export const stick = (c, { w, tip }) => straight(c, mid(w, tip, -0.05), tip);

// Cross-country: a long glide on one ski while the other leg swings out behind, the opposite arm pushes with its pole.
const HALF = [
  [0, [-3, -48], 33, [14, G], [-37, -13], [-52, -66], [62, 88]],
  [14, [-2, -46.5], 36, [12, G], [-40, -17], [-44, -60], [58, 84]],
  [30, [-4, -49], 32, [4, G], [-20, -8], [0, 14], [36, 62]],
  [42, [-5, -51], 28, [-8, G], [6, G], [46, 72], [2, 18]],
];
const striding = moved([...HALF, ...HALF.map(([t, hip, lean, near, far, one, two]) => [t + 50, hip, lean, far, near, two, one])],
  { soft: 0.04, look: 0.5, reach: [10, 9], knees: 0.95 });
export const gliding = withPoles(striding, 70, 8);
export function nordicSki(c, { a }) { // lifted at the back, its tip stays on the snow
  const d = clamp((G - a[1]) / 14) * 0.42; const [x, y] = [a[0] + 5, a[1] + 5]; const at = (r) => [x + Math.cos(d) * r, y + Math.sin(d) * r]; const [p, q] = at(38);
  thick(c, 1.4, () => { c.beginPath(); c.moveTo(...at(-34)); c.lineTo(...at(30)); c.quadraticCurveTo(p - 3, q, p + 3, q - 5); c.stroke(); });
}
const nordic = dressed(gliding, (J) => ({
  grip: [1, 1], far: 1.5, behind: (c) => { faint(c, 0.6, () => { nordicSki(c, J.F); stick(c, J.F); }); nordicSki(c, J.N); }, before: (c) => stick(c, J.N),
}));

// Snow (or water) that flies up behind the edges.
function spray(c, s, t, [x, y], strong) {
  c.fillStyle = s.colours.dark ? mix('#ffffff', s.colours.from, 0.72) : '#ffffff';
  for (let i = 0; i < 22; i += 1) {
    const u = frac(t * 5 + i / 22); const at = [x - u * (34 + 30 * noise(i * 5.1)), y - Math.sin(u * 2.6) * (6 + 20 * noise(i * 3.3))];
    faint(c, strong * (1 - u) * Math.min(1, u * 6), () => disk(c, at, 0.9 + 2.3 * noise(i * 1.7) * (1 + u)));
  }
}
// Down the slope on skis: deep into the knees in every turn, up in between, one pole after the other taps the snow.
function turning(t) {
  const deep = 0.5 - 0.5 * Math.cos(TAU * 2 * t); const hip = [-12 - 6 * deep, -47 + 11 * deep]; const lean = 38 + 13 * deep; const neck = from(hip, 180 - lean, TORSO);
  const tap = (u) => 1 - ease(Math.abs(frac(u + 0.5) - 0.5) / 0.2);
  const limb = (a, q) => {
    const e = from(neck, 22 + 26 * q, UPPER); const w = from(e, 78 + 6 * q, FORE); const v = rad(62 * q - 70);
    return { k: bend(hip, a, THIGH, SHIN, -1), a, e, w, tip: [w[0] + Math.sin(v) * 38, Math.min(0.5, w[1] + Math.cos(v) * 38)] };
  };
  return { hip, neck, head: headOn(neck, lean * 0.45), lean, deep, N: limb([3, G], tap(t)), F: limb([9, G - 1.5], tap(t + 0.5)) };
}
const alpineSki = (c, x, y) => thick(c, 1.5, () => { c.beginPath(); c.moveTo(x - 34, y); c.lineTo(x + 28, y); c.quadraticCurveTo(x + 37, y, x + 41, y - 6); c.stroke(); });
const alpine = dressed(eased(turning, 0.02), (J, t) => ({
  knees: 1, far: 1.5, reach: [11, 11], grip: [1, 1],
  behind: (c, s) => { spray(c, s, t, [-26, 1], 0.25 + 0.75 * J.deep); faint(c, 0.6, () => { stick(c, J.F); alpineSki(c, 12, -1.4); }); alpineSki(c, 6, 0.6); },
  before: (c) => stick(c, J.N),
}));

// Sideways on a board, the whole body leans from one curve into the next.
const carving = moved([
  [0, [-3, -47], 13, [15, -7], [-14, -5], [76, 66], [-84, -98]],
  [25, [-3, -38], 27, [16, -5], [-14, -5], [92, 84], [-58, -78]],
  [50, [-5, -48], 6, [15, -5], [-14, -7], [104, 98], [-72, -64]],
  [75, [-3, -39], 25, [16, -5], [-14, -5], [84, 74], [-86, -100]],
], { sides: [-1, 1], reach: [5, 5], knees: 1 });
const onBoard = ({ wheels, flying }) => dressed(carving, (J, t) => ({
  far: 1.6,
  behind: (c, s) => {
    const [a, b] = [J.F.a, J.N.a]; const m = mid(a, b, 0.5); if (flying) spray(c, s, t, [-28, 1], 0.65 - 0.35 * Math.cos(TAU * 2 * t));
    c.save(); c.translate(m[0], m[1] + (wheels ? 3 : 5.2)); c.rotate(Math.atan2(b[1] - a[1], b[0] - a[0]));
    thick(c, 2.4, () => { c.beginPath(); c.moveTo(-37, -5); c.quadraticCurveTo(-31, 0, -22, 0); c.lineTo(22, 0); c.quadraticCurveTo(31, 0, 37, -5); c.stroke(); });
    if (wheels) for (const x of [-19, 19]) { c.beginPath(); c.arc(x, 3.4, 2, 0, TAU); c.stroke(); }
    c.restore();
  },
}));

export const MOUNTAIN_SPORTS = {
  climb: { pose: climb, seconds: 6.5, rest: 0.1, size: 1.08 },
  ski: { pose: nordic, seconds: 3.6, rest: 0.1, size: 0.96 },
  downhill: { pose: alpine, seconds: 6.5, rest: 0.2 },
  snowboard: { pose: onBoard({ flying: true }), seconds: 7.3, rest: 0.25 },
  surf: { pose: onBoard({ flying: true }), seconds: 7.3, rest: 0.25 },
  skateboard: { pose: onBoard({ wheels: true }), seconds: 7.3, rest: 0.25 },
};
