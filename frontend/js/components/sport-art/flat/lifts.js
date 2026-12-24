// Strength in the flat landscape, with weights as they are: a bar runs towards us, so both its plates are seen, one before
// and one behind the person; dumbbells lie lengthwise in the hand. z = towards us, drawn as a short way to the right and down.
import { TAU, disk, from, frac, mid, straight } from '../drawing.js';
import { palm } from '../gear.js';
import { lunging } from '../lifts.js';
import { FORE, G, SHIN, THIGH, TORSO, UPPER, bend, chainOf, headOn, repetition } from '../score.js';

const near = ([x, y], z) => [x + 0.34 * z, y + 0.08 * z];
const HAND = 15; const PLATE = 47; // how far from the middle of the bar

export const standing = (hip, foot, side = -1) => ({ k: bend(hip, foot, THIGH, SHIN, side), a: foot });
// An arm that reaches its hand wherever that is: a little too far away, it is drawn a little longer.
export function reaching(shoulder, w, side = 1, spare = 0.4) {
  const longer = Math.max(1, (Math.hypot(w[0] - shoulder[0], w[1] - shoulder[1]) + spare) / (UPPER + FORE));
  return { e: bend(shoulder, w, UPPER * longer, FORE * longer, side), w };
}
const onBar = (neck, at, z = HAND) => [z, -z].map((q) => reaching(neck, near(at, q)));

function plate(c, p, [x, y], r) {
  c.fillStyle = p.gear; disk(c, [x - 1.8, y - 0.5], r); disk(c, [x, y], r);
  c.strokeStyle = p.pop; c.lineWidth = 2.2; c.beginPath(); c.arc(x, y, r - 3.6, 0, TAU); c.stroke();
}
function rod(c, colour, width, a, b) { c.strokeStyle = colour; c.lineWidth = width; straight(c, a, b); }
// Half of the barbell lies behind the person, half before; `start` = where the half before begins.
const barbell = (at, r = 11.5, start = 4) => ({
  behind: (c, { p }) => { rod(c, p.gear, 2.6, near(at, -PLATE - 9), near(at, start)); plate(c, p, near(at, -PLATE), r); },
  before: (c, { p }) => { rod(c, p.gear, 2.6, near(at, start), near(at, PLATE)); plate(c, p, near(at, PLATE), r); rod(c, p.gear, 2.6, near(at, PLATE), near(at, PLATE + 9)); },
});
// A dumbbell in the hand: the grip in the middle, a head at each end; `turn` = its direction.
function dumbbell(c, p, limb, turn) {
  c.save(); c.translate(...palm(limb, 1.6)); c.rotate(turn); rod(c, p.gear, 2.8, [-9, 0], [9, 0]);
  for (const s of [-9.8, 9.8]) { c.fillStyle = p.pop; c.beginPath(); c.roundRect(s - 3.9, -7.4, 7.8, 14.8, 2.8); c.fill(); c.fillStyle = p.gear; c.beginPath(); c.roundRect(s - 0.8, -4.4, 1.6, 8.8, 0.8); c.fill(); }
  c.restore();
}
const across = ({ e, w }) => Math.atan2(w[1] - e[1], w[0] - e[0]) + Math.PI / 2;
function post(c, p, x, top, low = 0, w = 4) { c.fillStyle = p.gearSoft; c.beginPath(); c.roundRect(x - w / 2, top, w, low - top, 1.6); c.fill(); }

// ---- with the barbell

function squat(t) {
  const d = repetition(t); const hip = [-2 - 19 * d, -62.2 + 31 * d]; const lean = 4 + 36 * d - 4 * d * d; const neck = from(hip, 180 - lean, TORSO);
  const at = [neck[0] - 5, neck[1] - 1]; const arm = (z) => { const w = near(at, z); return { e: [w[0] - 4 - 5 * d, w[1] + 15 - d], w }; };
  return { hip, neck, head: headOn(neck, lean * 0.5 - 2), lean, face: lean * 0.15, N: { ...standing(hip, [2, G]), ...arm(16) }, F: { ...standing(hip, [-3, G]), ...arm(-12) }, ...barbell(at, 11.5, 12) };
}
function press(t) {
  const up = 1 - repetition(t); const go = Math.sin(Math.PI * up); const hip = [0, -62.2 + 0.6 * go]; const lean = 1 - 6 * go; const neck = from(hip, 180 - lean, TORSO);
  const at = [10 - 9 * up + 3 * go, neck[1] - 0.5 - 33 * up]; const [n, f] = onBar(neck, at);
  return { hip, neck, head: headOn(neck, lean - 1 + 2 * up), lean, face: -6 * go, N: { ...standing(hip, [3, G]), ...n }, F: { ...standing(hip, [-4, G]), ...f }, ...barbell(at, 11.5, -4) };
}
function hinge(t) {
  const u = repetition(t); const lean = 3 + 66 * u; const hip = [-1 - 15 * u, -61.6 + 6.5 * u]; const neck = from(hip, 180 - lean, TORSO);
  const at = [9 + 0.5 * u - 1.5 * Math.sin(Math.PI * u), neck[1] + 33.6 - 1.2 * u]; const [n, f] = onBar(neck, at, 11);
  return { hip, neck, head: headOn(neck, lean * 0.86), lean, face: lean * 0.55, N: { ...standing(hip, [1, G]), ...n }, F: { ...standing(hip, [-4, G]), ...f }, ...barbell(at, 13, -4) };
}
function bench(t) {
  const up = 1 - repetition(t); const hip = [15, -29]; const neck = [-19, -31]; const at = [neck[0] + 10 - 8 * up, neck[1] - 8.5 - 25 * up]; const [n, f] = onBar(neck, at, 13);
  const leg = standing(hip, [45, G]); const bar = barbell(at, 11.5, -4); const x = neck[0] - 9;
  return {
    hip, neck, head: [-34, -32.5], lean: -87, face: -90, bun: true, shade: 50, N: { ...leg, ...n }, F: { k: [leg.k[0] - 4, leg.k[1] - 1], a: [41, -5.8], ...f },
    behind: (c, s) => { const { p } = s; post(c, p, x, neck[1] - 30); c.beginPath(); c.roundRect(x - 2, neck[1] - 24, 9, 3, 1.5); c.fill(); bar.behind(c, s); },
    between(c, { p }) {
      c.fillStyle = p.gear; c.beginPath(); c.roundRect(-46, -23, 70, 6, 3); c.fill();
      c.fillStyle = p.gearSoft; for (const q of [-37, 13]) { c.fillRect(q - 1.6, -17, 3.2, 15); c.beginPath(); c.roundRect(q - 8, -2.8, 16, 2.8, 1.4); c.fill(); }
    },
    before: bar.before,
  };
}

// ---- with the body, and with dumbbells

function pull(t) {
  const up = 1 - repetition(t); const at = [7, -130]; const lean = -4 - 9 * up; const neck = [at[0] - 5 - 7 * up, at[1] + 33 - 24 * up]; const hip = from(neck, lean, TORSO); const [n, f] = onBar(neck, at, 13);
  const leg = (more) => { const k = from(hip, 14 + 12 * up + more, THIGH); return { k, a: from(k, -40 - 16 * up + more, SHIN), p: 40 }; };
  const [far, end] = [near(at, -40), near(at, 40)];
  const side = (c, p, q, low) => { const x = q[0] - 59; post(c, p, x, q[1] - 5, low); rod(c, p.gearSoft, 3.4, [x, q[1]], q); };
  return {
    hip, neck, head: headOn(neck, 3 - 6 * up), lean, face: -12 * up, N: { ...leg(0), ...n }, F: { ...leg(-8), ...f },
    behind: (c, { p }) => { side(c, p, far, -1); side(c, p, end, 8); rod(c, p.gear, 3.4, far, near(at, 4)); }, before: (c, { p }) => rod(c, p.gear, 3.4, near(at, 4), end),
  };
}
function row(t) { // one knee and one hand on the bench, the other arm pulls the weight to the hip
  const u = repetition(t); const top = -28; const hip = [-15, -58 - 0.8 * u]; const lean = 80 - 3 * u; const neck = from(hip, 180 - lean, TORSO);
  const w = [neck[0] - 1 - 19 * u, neck[1] + 34.4 - 25.5 * u - 3 * Math.sin(Math.PI * u)]; const n = { e: bend(neck, w, UPPER, FORE, 1), w };
  const hand = [neck[0] + 4, top - 2.6]; const knee = [hip[0] + 8, top - 4.6];
  return {
    hip, neck, head: headOn(neck, lean - 6), lean, face: 42, N: { ...standing(hip, [-22, G + 2]), ...n }, F: { k: knee, a: [knee[0] - 27, top - 4], p: 92, e: bend(neck, hand, UPPER, FORE, 1), w: hand },
    behind(c, { p }) {
      for (const x of [-34, 30]) { post(c, p, x, top + 4, 0, 3.6); c.beginPath(); c.roundRect(x - 9, -3, 18, 3, 1.5); c.fill(); }
      c.fillStyle = p.gear; c.beginPath(); c.roundRect(-48, top, 92, 6.4, 3); c.fill();
    },
    before: (c, { p }) => dumbbell(c, p, n, -0.06),
  };
}
function lunge(t) {
  const J = lunging(t); const hanging = (x, z) => reaching(J.neck, near([J.neck[0] + x, J.neck[1] + 33.6], z), 1, 1);
  Object.assign(J.N, hanging(1, 8)); Object.assign(J.F, hanging(1, -14));
  return { ...J, behind: (c, { p }) => dumbbell(c, p, J.F, 0), before: (c, { p }) => dumbbell(c, p, J.N, 0) };
}
function curl(t) { // one arm after the other, the thumb up
  const hip = [0, -61.4]; const lean = 1 - 2 * Math.sin(TAU * t) ** 2; const neck = from(hip, 180 - lean, TORSO);
  const arm = (u) => { const up = frac(u) < 0.5 ? repetition(frac(u * 2)) : 0; const e = from(neck, 2 + 10 * up, UPPER); return { e, w: from(e, 10 + 122 * up, FORE) }; };
  const [n, f] = [arm(t), arm(t + 0.5)];
  return {
    hip, neck, head: headOn(neck, lean + 2), lean, face: 4, N: { ...standing(hip, [4, G]), ...n }, F: { ...standing(hip, [-5, G]), ...f },
    behind: (c, { p }) => dumbbell(c, p, f, across(f)), before: (c, { p }) => dumbbell(c, p, n, across(n)),
  };
}
function core(t) { // flat on the mat, then the back rolls up and the hands slide along the thighs to the knees
  const u = repetition(t); const hip = [8, -8.4]; const spine = [hip]; for (const [a, b] of [[-88, 40], [-89, 54], [-90, 68]]) spine.push(from(spine.at(-1), 180 - (a + b * u), TORSO / 3));
  const neck = spine[3]; const lean = -90 + 68 * u; const head = headOn(neck, lean + 11); const leg = standing(hip, [44, G]); const [x, y] = mid(hip, leg.k, 0.12 + 0.8 * u); const arm = reaching(neck, [x - 1, y - 6.5], 1, 0.3);
  const N = { ...leg, ...arm }; const F = { ...standing(hip, [40, G]), ...arm };
  return { hip, neck, head, chain: chainOf(hip, neck, head, N, F, spine.slice(1, 3)), bun: true, shade: 50, lean, face: -86 + 74 * u, N, F, behind: mat(-52, 116) };
}
export function mat(x, long) { return (c, { p }) => { c.fillStyle = p.pop; c.beginPath(); c.roundRect(x, -0.6, long, 4, 2); c.fill(); }; }

const POSES = { squat, press, hinge, bench, pull, barbellRow: row, lunge, curl, core };
export const FLAT_LIFTS = Object.fromEntries(Object.entries(POSES).map(([name, pose]) => [name, { pose, place: name === 'squat' ? 'squat' : 'lift', seconds: 6, rest: 0.42, size: 0.93 }]));
