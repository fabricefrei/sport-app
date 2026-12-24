// The movements of the flat landscape in which the whole figure turns (space.js): dancing, yoga, on a board, baseball.
import { TAU, clamp, disk, ease, faint, frac, noise, rad, straight } from '../drawing.js';
import { OUT, ball, lazily } from '../gear.js';
import { G, flowing } from '../score.js';
import { add, inSpace } from './space.js';

// Several numbers at once along the round: [percent, [values]].
function flowingAll(keys, soft) { const all = keys[0][1].map((_, i) => flowing(keys.map(([t, v]) => [t, v[i]]), soft)); return (t) => all.map((f) => f(t)); }
const share = (t, a, b) => ease((t * 100 - a) / (b - a)); // of the way from a to b percent
const lazy = (make) => { let f; return (t) => (f ??= make())(t); };

// ---- dancing: a step to the side and close, a step back, one turn on the left foot with the other at the knee, then wide open

// A foot that goes from place to place: [from, to, place, how high]. In between it stands perfectly still.
const footwork = (start, steps) => (t) => {
  let at = start; let high = 0;
  for (const [a, b, to, up] of steps) { const u = share(t, a, b); at = add(at, add(to, at, -1), u); high += up * Math.sin(Math.PI * u); }
  return [at[0], at[1] - high, at[2]];
};
const LEFT = [-7, G, 0]; const RIGHT = [7, G, 0];
const leftFoot = footwork(LEFT, [[9, 17, [15, G - 2.5, 1], 4], [21, 29, [-9, G, 0], 5], [88, 96, LEFT, 1]]);
const rightFoot = footwork(RIGHT, [[1, 9, [27, G, 0], 4], [30, 37, [13, G, 3], 4], [40, 47, [-1, -34, 5], 0], [58, 65, [27, G, 0], 0], [84, 93, RIGHT, 5]]);
const LOW = [20, 12, 6, 22]; const OPEN = [84, 10, 92, 8]; const ROUND = [48, 38, -86, 14];
const steps = lazy(() => {
  const hip = flowingAll([[0, [0, -59.5]], [5, [9, -57]], [11, [22, -59]], [17, [22, -58]], [25, [4, -57]], [31, [-5, -59]], [38, [0, -52]], [44, [-7, -62.4]], [58, [-7, -62.4]], [67, [18, -50.5]], [79, [19, -51.5]], [89, [6, -57.5]]], 0.02);
  const lean = flowing([[0, 0], [9, 5], [17, 3], [27, -5], [36, 0], [44, 0], [58, 0], [68, 8], [78, 10], [90, 0]], 0.024);
  const sway = flowing([[0, 0], [10, 14], [25, -14], [31, 0], [37.5, 24], [44, 0], [60, 0], [70, 12], [80, 12], [92, 0]], 0.03);
  const left = flowingAll([[0, LOW], [10, [66, 14, 78, 12]], [17, [40, 20, 30, 34]], [27, OPEN], [37, OPEN], [45, ROUND], [57, ROUND], [68, [56, 0, 62, 0]], [79, [58, 0, 66, 0]], [92, LOW]], 0.026);
  const right = flowingAll([[0, LOW], [10, OPEN], [17, [52, 18, 60, 26]], [27, [62, 14, 74, 12]], [37, [50, 44, 8, 56]], [45, ROUND], [57, ROUND], [68, [140, 4, 152, 2]], [79, [146, 4, 158, 2]], [92, LOW]], 0.026);
  return (t) => ({ hip: hip(t), lean: lean(t), sway: sway(t), arms: [left(t), right(t)] });
});
function dance(t) {
  const { hip: [x, y], lean, sway, arms } = steps(t); const u = clamp((t - 0.4) / 0.21); const turn = -360 * u * u * u * (u * (6 * u - 15) + 10);
  const onToes = share(t, 40, 45) * (1 - share(t, 57, 62)); const atKnee = share(t, 40, 46) * (1 - share(t, 58, 65)); const tap = share(t, 9, 17) * (1 - share(t, 21, 28)); const open = share(t, 60, 66) * (1 - share(t, 82, 90));
  const [lx, ly, lz] = leftFoot(t);
  return inSpace({
    hip: [x, y, 0], roll: lean, yaw: turn, twist: sway, axis: -9, nod: 3 * open, arms,
    legs: [{ a: [lx, ly - 5.4 * onToes, lz], out: 42, toe: 44 * onToes + 40 * tap },
      { a: rightFoot(t), out: 42 - 10 * atKnee, toe: 66 * Math.sin(Math.PI * 0.5 * atKnee) + 14 * Math.sin(Math.PI * share(t, 84, 93)), pole: [0.7 + atKnee * 2.2, 0, 1 - 0.7 * atKnee] }],
  });
}

// ---- yoga: sitting cross-legged; the arms rise, the upper body bends gently to one side and to the other

const REST = [15, 20, -110, 20]; const TOP = [180, 0, 205, 0]; const BETWEEN = [88, 8, 96, 6];
const breathing = lazy(() => {
  const arms = flowingAll([[0, REST], [6, REST], [13, BETWEEN], [21, TOP], [79, TOP], [87, BETWEEN], [95, REST]], 0.024); const side = flowing([[0, 0], [24, 0], [36, 17], [42, 17], [55, -17], [61, -17], [73, 0], [90, 0]], 0.034);
  return (t) => [arms(t), side(t)];
});
function yoga(t) {
  const [[a, f, b, g], roll] = breathing(t); const arm = [a, f + Math.sin(TAU * 3 * t) * 0.5, b, g];
  const legs = [-1, 1].map((d) => ({ k: [d * 27.5, -6.6, 13], a: [-d * 9, d > 0 ? -4.4 : -5, d > 0 ? 24 : 20], out: -78, toe: 4 }));
  return { ...inSpace({ hip: [0, -9.5, 0], roll, sit: true, follow: 1, high: 0.1, legs, arms: [arm, arm] }), behind(c, { p }) { c.fillStyle = p.pop; c.beginPath(); c.roundRect(-42, -0.6, 86, 4, 2); c.fill(); } };
}

// ---- on a board: sideways, the eyes ahead, down into the knees and up again from curve to curve

const curves = lazy(() => { const low = flowing([[0, 0], [22, 1], [50, 0.1], [72, 1]], 0.05); const edge = flowing([[0, 0], [22, 1], [50, 0], [72, -1]], 0.05); return (t) => [low(t), edge(t)]; });
// What flies up behind: n flakes or drops from x on, `strong` = how many are seen.
export function spray(c, s, t, x, strong, n = 12) {
  c.fillStyle = s.p.spray;
  for (let i = 0; i < n; i += 1) { const u = frac(t * 6 + i / n); faint(c, (1 - u) * Math.min(1, u * 6) * strong, () => disk(c, [x - u * 42, 0.5 - Math.sin(u * 2.7) * (8 + 13 * noise(i * 3.3))], 1.2 + 2.2 * noise(i * 1.7))); }
}
const onBoard = ({ wheels, wet }) => (t) => {
  const [low, edge] = curves(t); const tip = -2.5 * edge; const swing = 10 * edge; const up = wheels ? 3.4 : 0;
  const foot = (x) => [x + 2, G - 3.4 - up + Math.tan(rad(tip)) * x, 0];
  const deck = (c, s) => {
    const { p } = s; c.save(); c.translate(2, -2.2 - up); c.rotate(rad(tip)); c.fillStyle = wet ? p.pop : p.gear; c.beginPath(); c.moveTo(-43, -5.6); c.quadraticCurveTo(-35, -1.6, -26, -1.6); c.lineTo(26, -1.6);
    c.quadraticCurveTo(35, -1.6, 43, -5.6); c.quadraticCurveTo(38, 2.4, 27, 2.4); c.lineTo(-27, 2.4); c.quadraticCurveTo(-38, 2.4, -43, -5.6); c.fill();
    if (wheels) { c.fillStyle = p.pop; for (const x of [-22, 22]) disk(c, [x, 4], 3.4); }
    c.restore(); if (!wheels) spray(c, s, t, -32, 0.35 + 0.65 * Math.abs(edge));
  };
  return inSpace({
    hip: [1 + 2 * edge, -53 - up + 13 * low, -5 * low], roll: 6 + 4 * low, pitch: 7 + 15 * low, yaw: 14, look: 62, axis: 2, hat: !wheels && !wet, behind: deck,
    legs: [{ a: foot(-17), out: 8, pole: [-0.8, 0, 1] }, { a: foot(17), out: 16, pole: [0.8, 0, 1] }], arms: [[74 + swing, 0, 92 + swing, 8], [66 - swing, 22, 80 - swing, 26]],
  });
};

// ---- baseball: weight back, a short step, the hips turn first, then the shoulders, and the bat comes round level

const swing = lazy(() => {
  const all = {
    hips: flowing([[0, -8], [30, -8], [42, -16], [55, 58], [64, 74], [84, 70]], 0.02), chest: flowing([[0, -22], [30, -22], [44, -36], [57, 48], [66, 92], [84, 88]], 0.018),
    step: flowing([[0, 0], [27, 0], [37, 1], [46, 0]], 0.014), shift: flowing([[0, -3], [30, -3], [42, -7], [56, 5], [68, 7], [84, 6]], 0.022),
    round: flowing([[0, 205], [30, 205], [43, 196], [50, 150], [56.5, 62], [61, -30], [67, -120], [74, -156], [88, -156]].map(([k, v]) => [k, v + 3.6 * k]), 0.011), // where the bat points
    steep: flowing([[0, 58], [30, 58], [43, 48], [51, 8], [57, -4], [63, 14], [72, 34], [86, 36]], 0.013),
    hands: flowingAll([[0, [-13, -31, 11]], [30, [-13, -31, 11]], [43, [-15, -32, 7]], [50, [-8, -24, 19]], [57, [0, -19, 26]], [63, [8, -25, 22]], [71, [13, -34, 11]], [86, [13, -34, 11]]], 0.013),
  };
  return (t) => Object.fromEntries(Object.entries(all).map(([name, f]) => [name, f(t)]));
});
function batting(t) {
  const { hips, chest, step, shift, round, steep, hands } = swing(t); const through = share(t, 44, 57) * (1 - share(t, 88, 99)); const a = rad(round - 360 * frac(t)); const e = rad(steep);
  const way = [Math.cos(a) * Math.cos(e), -Math.sin(e), Math.sin(a) * Math.cos(e)]; let hold; const at = (r) => { const v = add(hold, way, r); return [v[0], v[1] + 0.24 * v[2]]; }; // a place on the bat
  const J = inSpace({
    hip: [shift, -53.5 + 1.5 * through + 0.5 * Math.sin(TAU * 3 * t) * (1 - through), 0], yaw: hips, twist: chest - hips, roll: 2 - 5 * through, pitch: 9 - 5 * through, axis: shift, stand: true, gaze: 58 + 12 * through, cap: true, high: 0.24,
    hands, grips: (h) => { hold = h; return [add(h, way, 2.4), add(h, way, -2.4)]; },
    legs: [{ a: [-16 + 2 * through, G - 5 * through, -2], out: 6 - 66 * through, toe: 40 * through, pole: [-0.5 + 1.3 * through, 0, 1 - 0.3 * through] }, { a: [16 - 3 * step, G - 8 * step, 2], out: 24 + 30 * through, toe: 16 * step, pole: [0.6, 0, 1] }],
  });
  const bat = (c, { p }) => { c.strokeStyle = p.gear; c.lineWidth = 2.6; straight(c, at(-5), at(12)); c.lineWidth = 5.6; straight(c, at(15), at(37)); };
  return { ...J, at, [Math.sin(a) > -0.12 ? 'before' : 'behind']: bat };
}
const HIT = 0.565; const LASTS = 4.6; const meeting = lazily(() => { const at = batting(HIT).at(30); return () => at; });
function pitched(t) { // the ball comes in flat and flies away high
  const [x, y] = meeting(0); const u = (t - HIT) * LASTS;
  if (u < 0) return u > -0.42 ? [x + 3 - u * 330, y + 58 * u * u + u * 22] : null;
  return u < 0.6 && x + u * 300 < OUT + 37 ? [x + 3 + u * 300, y - 250 * u + 165 * u * u] : null;
}
const baseball = (t) => { const J = batting(t); return { ...J, before(c, s) { J.before?.(c, s); ball(c, s, pitched(t), 3); } }; };

export const TURNING = {
  dance: { pose: dance, place: 'stage', seconds: 10.8, rest: 0.79, size: 0.92 },
  yoga: { pose: yoga, place: 'yoga', seconds: 18.8, rest: 0.4, size: 1.12 },
  snowboard: { pose: onBoard({}), place: 'slope', seconds: 6, rest: 0.25, stride: 374, slope: -8 },
  skateboard: { pose: onBoard({ wheels: true }), place: 'promenade', seconds: 6, rest: 0.25, stride: 330 },
  surf: { pose: onBoard({ wet: true }), place: 'sea', seconds: 6, rest: 0.25, stride: 330 },
  baseball: { pose: baseball, place: 'baseball', seconds: 5.8, rest: 0.42 },
};
