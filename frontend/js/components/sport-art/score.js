// How a movement is written down for the picture on Training, and how it becomes soft.
//
// A pose is where every joint is at one moment: x to the right (the way the figure looks), y up from the ground is
// negative, about 115 units tall. From the side { hip, neck, head, N, F } with the near and the far limbs { k, a, e, w } =
// knee, ankle, elbow, wrist; from the front { front: true, hip, chest, head, L, R } with { k, a, s, e, w } (s = shoulder).
// What the brush needs besides: chain (the joints as lines), knees (how far they bend, 0 to 1), reach (how far the leg
// strokes go beyond the ankles), grip (how far the arm strokes go beyond the wrists: almost nothing around a handle), and
// behind / before, which draw what the person holds or stands on.
import { ease, frac, from, mid, rad } from './drawing.js';

export const THIGH = 29; export const SHIN = 28; export const TORSO = 34; export const UPPER = 18.5; export const FORE = 16.5;
export const G = -4.6; // the ankle of a foot on the ground

// The joint between two ends; side 1 or -1 says to which side it bends. Close to the full length it gives way softly, so
// that nothing jerks when an arm or a leg gets straight.
export function bend([ax, ay], [bx, by], one, two, side) {
  const far = Math.hypot(bx - ax, by - ay); const most = one + two - 0.25;
  const d = far < most - 3 ? far : most - 3 * Math.exp(-(far - most + 3) / 3);
  const a = Math.atan2(by - ay, bx - ax) + side * Math.acos(Math.max(-1, Math.min(1, (one * one + d * d - two * two) / (2 * one * d))));
  return [ax + Math.cos(a) * one, ay + Math.sin(a) * one];
}
export const headOn = (neck, lean, len = 14.5) => from(neck, 180 - lean, len);

// A closed curve through [percent of the round, value]. `slope` gives its direction in each of them.
function closed(points, slopeAt) {
  const n = points.length;
  const at = (i) => [points[((i % n) + n) % n][0] + Math.floor(i / n) * 100, points[((i % n) + n) % n][1]];
  const slopes = points.map((_, i) => slopeAt(at(i - 1), at(i), at(i + 1)));
  return (t) => {
    let x = frac(t) * 100; if (x < points[0][0]) x += 100;
    let i = n - 1; while (points[i][0] > x) i -= 1;
    const [x0, y0] = at(i); const [x1, y1] = at(i + 1); const h = x1 - x0; const u = (x - x0) / h;
    return (2 * u ** 3 - 3 * u * u + 1) * y0 + (u ** 3 - 2 * u * u + u) * h * slopes[i]
      + (-2 * u ** 3 + 3 * u * u) * y1 + (u ** 3 - u * u) * h * slopes[(i + 1) % n];
  };
}
export const loop = (points) => closed(points, ([x0, y0], _, [x1, y1]) => (y1 - y0) / (x1 - x0));
// One that never swings past its points: a foot that stands, stands still.
const steady = (points) => closed(points, ([x0, y0], [x1, y1], [x2, y2]) => {
  const a = (y1 - y0) / (x1 - x0); const b = (y2 - y1) / (x2 - x1);
  return a * b <= 0 ? 0 : (3 * (x2 - x0)) / ((2 * x2 - x1 - x0) / a + (x2 + x1 - 2 * x0) / b);
});

// The soft average over a short part of the round (`soft`), as weights for the neighbours of one of n moments.
function neighbours(soft, n) {
  const reach = Math.ceil(soft * n * 2.6); const out = []; let sum = 0;
  for (let j = -reach; j <= reach; j += 1) { const v = Math.exp(-0.5 * (j / (soft * n)) ** 2); out.push([j, v]); sum += v; }
  return out.map(([j, v]) => [j, v / sum]);
}
// The steady curve with all corners taken out, read `late` parts of the round later.
export function flowing(points, soft, late = 0) {
  const N = 240; const f = steady(points); const raw = Array.from({ length: N }, (_, i) => f(i / N)); const near = neighbours(soft, N);
  const all = raw.map((_, i) => near.reduce((sum, [j, v]) => sum + v * raw[(i + j + N) % N], 0));
  return (t) => { const x = frac(t - late) * N; const i = Math.floor(x); return all[i % N] + (all[(i + 1) % N] - all[i % N]) * (x - i); };
}

// A movement from a few key moments: [percent of the round, hip, how far the body leans, near foot, far foot,
// near [upper arm, forearm], far [upper arm, forearm]], arms as directions (0 = down, 90 = the way it looks, 180 = up).
// The hip goes first, then the back, the upper arm, the forearm: that makes it flow instead of clicking from pose to pose.
// The curves are worked out when the movement is first shown.
export function moved(keys, { soft = 0.034, late = 1, sides = [-1, -1], knees = 0.8, look = 0.6, curve = 0, round = 1, reach, arch } = {}) {
  let read = null;
  const prepare = () => {
    const track = (pick, after = 0) => flowing(keys.map((k) => [k[0], pick(k)]), soft, after * late);
    const both = (i, one = 0, two = one) => [track((k) => k[i][0], one), track((k) => k[i][1], two)];
    return { hip: both(1), lean: track((k) => k[2], 0.012), N: both(3), F: both(4), armN: both(5, 0.022, 0.05), armF: both(6, 0.022, 0.05) };
  };
  return (t) => {
    read ??= prepare();
    const pair = ([a, b]) => [a(t), b(t)]; const hip = pair(read.hip); const lean = read.lean(t); const neck = from(hip, 180 - lean, TORSO);
    const back = (u, d) => { const m = mid(hip, neck, u); return [m[0] - Math.cos(rad(lean)) * d, m[1] - Math.sin(rad(lean)) * d]; };
    const limb = (foot, arm, side) => {
      const [x, y] = pair(foot); const a = [x, Math.min(G, y)]; const [upper, fore] = pair(arm); const e = from(neck, upper, UPPER);
      return { k: bend(hip, a, THIGH, SHIN, side), a, e, w: from(e, fore, FORE) };
    };
    const N = limb(read.N, read.armN, sides[0]); const F = limb(read.F, read.armF, sides[1]); const head = headOn(neck, lean * look);
    const bow = arch ? arch(t) : curve * lean * 0.12 + round;
    return { hip, neck, head, N, F, lean, knees, reach, chain: chainOf(hip, neck, head, N, F, [back(0.35, bow), back(0.7, bow * 0.8)]) };
  };
}
export const chainOf = (hip, neck, head, N, F, back) => ({
  legs: [[hip, N.k, N.a], [hip, F.k, F.a]], arms: [[neck, N.e, N.w], [neck, F.e, F.w]], spine: [hip, ...back, neck], head, up: neck,
});

// The joints of any pose as lines: two legs, two arms, the spine from the hip up.
export function chains(J) {
  if (J.chain) return J.chain;
  if (J.front) {
    const top = [J.chest[0], J.chest[1] + 1]; const leg = (l) => [J.hip, l.k, l.a]; const arm = (l) => [top, l.s, l.e, l.w];
    return { legs: [leg(J.R), leg(J.L)], arms: [arm(J.R), arm(J.L)], spine: [J.hip, mid(J.hip, top, 0.5), top], head: [J.head[0], J.head[1] - 1], up: top };
  }
  const along = rad(180 - J.lean); const bow = J.bow ?? 0.6;
  const back = (u, x) => {
    const [px, py] = mid(J.hip, J.neck, u); const b = x - bow * 4 * Math.max(0, u * (1.1 - u));
    return [px - Math.cos(along) * b, py + Math.sin(along) * b];
  };
  const chain = chainOf(J.hip, J.neck, J.head, J.N, J.F, [back(0.35, -1), back(0.7, 0)]);
  if (J.swapLegs) chain.legs.reverse();
  return chain;
}

// A pose with every corner taken out: all its points averaged over a short part of the round; `which` leaves some of them as
// they are (by name, like 'L.w' for the hand that holds something).
export function eased(pose, soft, which = /./) {
  const N = 180; let table = null; const isPoint = (v) => Array.isArray(v) && v.length === 2 && typeof v[0] === 'number';
  const eachPoint = (at, visit, path = '') => {
    for (const [key, v] of Object.entries(at)) {
      if (isPoint(v)) { if (which.test(path + key)) visit(path + key, v, at, key); }
      else if (v && typeof v === 'object' && !Array.isArray(v)) eachPoint(v, visit, `${path}${key}.`);
    }
  };
  const prepare = () => {
    const raw = Array.from({ length: N }, (_, i) => { const m = {}; eachPoint(pose(i / N), (name, v) => { m[name] = v; }); return m; });
    const near = neighbours(soft, N);
    return Object.fromEntries(Object.keys(raw[0]).map((name) => [name, raw.map((_, i) => near.reduce((sum, [j, v]) => {
      const q = raw[(i + j + N) % N][name]; return [sum[0] + v * q[0], sum[1] + v * q[1]];
    }, [0, 0]))]));
  };
  return (t) => {
    table ??= prepare();
    const J = pose(t); const x = frac(t) * N; const i = Math.floor(x) % N;
    eachPoint(J, (name, _, at, key) => { at[key] = mid(table[name][i], table[name][(i + 1) % N], x - Math.floor(x)); });
    return J;
  };
}

// A pose together with what the person holds or stands on: `add(J, t)` gives grip, reach, behind and before.
export const dressed = (pose, add) => (t) => { const J = pose(t); J.chain ??= chains(J); return Object.assign(J, add(J, t)); };
export function armTo(J, near, wrist, side = 1, share = 1) {
  const l = near ? J.N : J.F; l.e = bend(J.neck, wrist, UPPER * share, FORE * share, side); l.w = wrist;
  J.chain.arms[near ? 0 : 1] = [J.neck, l.e, l.w];
}
// One repetition: down, short hold, up, short hold.
export const repetition = (t) => (t < 0.4 ? ease(t / 0.4) : t < 0.48 ? 1 : t < 0.84 ? 1 - ease((t - 0.48) / 0.36) : 0);
