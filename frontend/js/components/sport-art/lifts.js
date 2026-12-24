// The nine lifts of the picture on Training, one for each movement of the exercise library. Hands close on the bar;
// weights lie in front of the body.
import { faint, from, straight } from './drawing.js';
import { FORE, G, SHIN, THIGH, TORSO, UPPER, armTo, bend, dressed, eased, headOn, moved, repetition } from './score.js';
import { barbell, weight } from './gear.js';

// Someone seen from the front: { stand, hand(side), knee?, elbow?, air? }, side 1 and -1.
export function facing(hip, chest, o) {
  const side = (s) => {
    const h = [hip[0] + s * 5.4, hip[1]]; const shoulder = [chest[0] + s * 12.2, chest[1]]; const a = [s * o.stand, (o.air ?? 0) - 4.4]; const w = o.hand(s);
    return { k: o.knee ? o.knee(s, h, a) : bend(h, a, THIGH - 1, SHIN - 1, -s), a, s: shoulder, e: o.elbow ? o.elbow(s, shoulder, w) : bend(shoulder, w, UPPER, FORE, s), w };
  };
  return { front: true, hip, chest, head: [chest[0], chest[1] - 18.5], L: side(-1), R: side(1) };
}

function squat(t) {
  const d = repetition(t); const hip = [0, -60 + 30 * d]; const chest = [0, hip[1] - 33 + 3 * d]; const bar = chest[1] - 3;
  const knee = (s, h, a) => [s * (10.5 + 14 * d), (h[1] + a[1]) / 2 - 2 * d];
  return { ...facing(hip, chest, { stand: 14, knee, hand: (s) => [s * 23, bar + 0.5], elbow: (s, sh) => [sh[0] + s * 9.5, sh[1] + 14 - 2 * d] }), bar: [0, bar] };
}
function press(t) {
  const u = 1 - repetition(t); const hip = [0, -61 + 3 * u * (1 - u)]; const chest = [0, hip[1] - 33]; const bar = chest[1] - 5 - 33 * u;
  return { ...facing(hip, chest, { stand: 11, hand: (s) => [s * 20, bar] }), bar: [0, bar] };
}
const PULL_BAR = -132;
function pull(t) {
  const u = 1 - repetition(t); const chest = [0, PULL_BAR + 37 - 27 * u]; const hip = [0, chest[1] + 34];
  const J = facing(hip, chest, { stand: 6, hand: (s) => [s * 23, PULL_BAR + 1], elbow: (s, sh, w) => bend(sh, w, UPPER + 1, FORE + 1, s) });
  for (const [l, s] of [[J.L, -1], [J.R, 1]]) { l.k = [s * 6.5, hip[1] + 27]; l.a = [s * 4.5, hip[1] + 47 + 2 * u]; }
  return J;
}
function hinge(t) {
  const d = repetition(t); const a = [0, G]; const k = from(a, 180 - (3 + 5 * d), SHIN); const hip = from(k, 180 + (3 + 24 * d), THIGH); const lean = 4 + 66 * d;
  const neck = from(hip, 180 - lean, TORSO); const w = [neck[0] * (1 - d) + (9 + 2 * d) * d + 7 * (1 - d), neck[1] + UPPER + FORE - 1.2];
  const e = bend(neck, w, UPPER, FORE, 1); const far = ([x, y]) => [x - 3, y - 1.2];
  return { hip, neck, head: headOn(neck, lean * 0.86), N: { k, a, e, w }, F: { k: far(k), a: far(a), e: far(e), w: far(w) }, lean };
}
function bench(t) {
  const d = repetition(t); const hip = [15, -29]; const neck = [-19, -31]; const w = [-16 + 3 * d, -66 + 24 * d]; const a = [45, G];
  const e = bend(neck, w, UPPER, FORE, 1); const k = bend(hip, a, THIGH, SHIN, -1);
  return { hip, neck, head: [-34, -32.5], N: { k, a, e, w }, F: { k: [k[0] - 4, k[1] - 1], a: [41, -5.8], e, w }, lean: -87 };
}

export const lunging = moved([
  [0, [0, -58], 3, [17, G], [-17, -7], [4, 6], [-2, 0]],
  [44, [-1, -36], 5, [21, G], [-27, -8], [4, 6], [-2, 0]],
  [52, [-1, -36], 5, [21, G], [-27, -8], [4, 6], [-2, 0]],
  [90, [0, -58], 3, [17, G], [-17, -7], [4, 6], [-2, 0]],
], { knees: 0.95, reach: [18, 12] });
const rowing = moved([
  [0, [-9, -51], 62, [2, G], [-2, G], [4, 8], [1, 5]],
  [38, [-9, -52], 58, [2, G], [-2, G], [-72, 14], [-75, 11]],
  [48, [-9, -52], 58, [2, G], [-2, G], [-72, 14], [-75, 11]],
  [88, [-9, -51], 62, [2, G], [-2, G], [4, 8], [1, 5]],
], { knees: 0.9, reach: [18, 15], look: 0.85 });
const curling = moved([
  [0, [0, -59.5], 1, [6, G], [-5, G], [2, 10], [-2, 6]],
  [38, [0, -59.5], -2, [6, G], [-5, G], [14, 146], [10, 142]],
  [48, [0, -59.5], -2, [6, G], [-5, G], [14, 146], [10, 142]],
  [88, [0, -59.5], 1, [6, G], [-5, G], [2, 10], [-2, 6]],
], { knees: 0.95, reach: [19, 16] });
const crunching = moved([
  [0, [2, -7], -84, [44, G], [40, G], [168, 178], [164, 174]],
  [40, [2, -8], -42, [44, G], [40, G], [104, 78], [100, 74]],
  [50, [2, -8], -42, [44, G], [40, G], [104, 78], [100, 74]],
  [90, [2, -7], -84, [44, G], [40, G], [168, 178], [164, 174]],
], { knees: 0.95, reach: [12, 9], look: 0.92, curve: -0.9 });
const above = ([x, y]) => [x, y - 2.4]; // lying on the mat, not in it
function core(t) {
  const { chain, ...J } = crunching(t); const up = (line) => line.map(above);
  return { ...J, chain: { legs: chain.legs.map(up), arms: chain.arms.map(up), spine: up(chain.spine), head: above(chain.head), up: above(chain.up) } };
}

const withBar = (pose) => dressed(eased(pose, 0.03), (J) => ({ grip: [1.5, 1.5], behind: (c) => barbell(c, J.bar) }));
const dumbbells = (J) => ({ grip: [0, 0], behind: (c) => faint(c, 0.5, () => weight(c, J.F.w, 5.8)), before: (c) => weight(c, J.N.w, 5.8) });
const inFront = (r) => (J) => ({ grip: [0, 0], before: (c) => weight(c, J.N.w, r) });
const mat = (c) => straight(c, [-56, 1.4], [58, 1.4]);
const rack = (c) => straight(c, [-46, 0], [-46, PULL_BAR], [46, PULL_BAR], [46, 0]);
const bank = (c) => { straight(c, [-46, -23.4], [24, -23.4]); straight(c, [-36, -23.4], [-36, 0]); straight(c, [14, -23.4], [14, 0]); };
const POSES = {
  squat: withBar(squat), press: withBar(press),
  pull: dressed(eased(pull, 0.03), () => ({ grip: [1.5, 1.5], behind: rack })),
  hinge: dressed(eased(hinge, 0.03), inFront(16)),
  bench: dressed(eased(bench, 0.03), (J) => ({ ...inFront(16)(J), reach: [7, 6], behind: bank })),
  lunge: dressed(lunging, (J) => {
    const [x, y] = J.neck; armTo(J, true, [x + 9, y + 33.4]); armTo(J, false, [x - 9, y + 33.4], -1);
    return dumbbells(J);
  }),
  row: dressed(rowing, inFront(14)), curl: dressed(curling, dumbbells), core: dressed(core, () => ({ behind: mat })),
};
// The row with a barbell is `barbellRow`: `row` is the boat (sports.js).
export const LIFTS = Object.fromEntries(Object.entries(POSES).map(([name, pose]) => [name === 'row' ? 'barbellRow' : name, { pose, seconds: 6, rest: 0.42, size: 0.895 }]));
