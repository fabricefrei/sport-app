// The ball sports of the picture on Training: each a movement (score.js) with its ball and what hits it (gear.js).
import { TAU, clamp, ease, faint, flat, frac, from, mid, rad, straight, thick } from './drawing.js';
import { FORE, G, UPPER, armTo, dressed, flowing, moved } from './score.js';
import { OUT, ball, flown, inHand, lazily, momentOf, palm, racket, trip } from './gear.js';
import { runningWith } from './sports.js';

// ---- kicked and thrown

const kicking = moved([
  [0, [-6, -58], 6, [-13, -9], [-2, G], [-20, 14], [28, 56]],
  [26, [-4, -56], 10, [-35, -25], [0, G], [34, 66], [-48, -30]],
  [46, [0, -56], 2, [13, -7], [1, G], [4, 28], [16, 38]],
  [62, [2, -57.5], -10, [42, -33], [1, G], [-44, -22], [62, 88]],
  [82, [-1, -57], 0, [14, -13], [0, G], [-22, 8], [38, 64]],
], { reach: [17, 17], knees: 0.86 });
const kicked = lazily(() => { // the ball rolls in, waits, and leaves the foot
  const x = 23; const hit = momentOf(kicking, 0.3, 0.7, (J) => J.N.a[0] + 4 > x - 5);
  return trip([[hit, x, -5.4], [hit + 17, OUT, -62, 6], [hit + 36, OUT, -5.4], [hit + 84, x, -5.4, 0, 2.2], [hit + 100, x, -5.4]]);
});
const football = dressed(kicking, (J, t) => ({ before: (c, s) => ball(c, s, kicked(t), 5.2) }));

// A jump shot: the ball goes up with both hands, leaves at the highest point and flies in a high arc.
export const shooting = moved([
  [0, [-2, -55], 8, [8, G], [-8, G], [38, 96], [34, 92]],
  [20, [-4, -46], 16, [8, G], [-8, G], [34, 108], [30, 104]],
  [42, [0, -66], 0, [5, -13], [-6, -14], [128, 196], [122, 186]],
  [56, [1, -70], -2, [4, -18], [-7, -20], [158, 164], [140, 172]],
  [72, [1, -58], 3, [7, G], [-7, -6], [150, 132], [118, 112]],
  [86, [-1, -54], 7, [8, G], [-8, G], [70, 90], [60, 84]],
], { reach: [18, 15] });
export const inBothHands = (J) => mid(palm(J.N, 5.5), palm(J.F, 5.5), 0.35);
const shot = lazily(() => trip([[53, ...inBothHands(shooting(0.53))], [75, OUT, -104, 24], [82, OUT, -70], [104, ...inBothHands(shooting(0.04)), 8]]));
const basketball = dressed(shooting, (J, t) => ({
  grip: [1, 1], before: (c, s) => ball(c, s, t > 0.04 && t < 0.53 ? inBothHands(J) : shot(t), 6.2),
}));

const smashing = moved([
  [0, [-2, -56], 5, [8, G], [-9, G], [30, 74], [24, 70]],
  [20, [-5, -46], 20, [8, G], [-10, G], [4, 40], [2, 38]],
  [46, [-1, -71], -8, [-6, -22], [-15, -24], [172, 214], [142, 156]],
  [57, [2, -73], 5, [3, -21], [-12, -25], [150, 148], [92, 76]],
  [74, [3, -60], 14, [10, -7], [-6, -9], [82, 66], [22, 18]],
  [84, [1, -51], 12, [10, G], [-8, G], [32, 58], [16, 46]],
], { reach: [17, 15] });
const smashed = lazily(() => { const [x, y] = palm(smashing(0.56).N, 8); return flown(4.6, [[36, OUT, -92], [56, x + 1, y], [65, OUT, -84]]); });
const volleyball = dressed(smashing, (J, t) => ({ grip: [3, 5], before: (c, s) => ball(c, s, smashed(t), 5.2) }));

// Handball: a long step, a jump, the ball far behind the head and over the shoulder.
export const throwing = moved([
  [0, [-9, -56], 8, [16, -6], [-22, -7], [20, 60], [40, 70]],
  [22, [-3, -54], 5, [12, G], [-22, -13], [104, 188], [82, 96]],
  [42, [1, -70], -9, [-14, -28], [8, -32], [196, 262], [98, 104]],
  [58, [4, -72], 9, [-19, -26], [6, -20], [160, 158], [48, 60]],
  [74, [4, -60], 18, [-14, -14], [14, -6], [70, 48], [-6, 20]],
  [88, [-4, -54], 13, [-2, -10], [10, G], [26, 44], [14, 44]],
], { reach: [17, 15] });
const thrown = lazily(() => trip([[58, ...palm(throwing(0.58).N, 4.4)], [72, OUT, -84], [82, OUT, -66], [104, ...palm(throwing(0.04).N, 4.4), 5]]));
const handball = dressed(throwing, (J, t) => ({
  grip: [1, 5], before: (c, s) => ball(c, s, t > 0.04 && t < 0.58 ? palm(J.N, 4.4) : thrown(t), 4.4),
}));

// Rugby and American football: running with the egg in the arm, held against the ribs.
const rugby = dressed(runningWith, (J, t) => {
  const b = Math.sin(TAU * 2 * t); const e = from(J.neck, -4 + 3 * b, UPPER); const w = from(e, 112 + 3 * b, FORE);
  Object.assign(J.N, { e, w }); J.chain.arms[0] = [J.neck, e, w]; const at = mid(e, w, 0.72);
  return { grip: [1, 6], before: (c, s) => { c.fillStyle = s.colours.accent; c.beginPath(); c.ellipse(at[0] + 1, at[1] - 5.6, 8, 4.9, -0.38, 0, TAU); c.fill(); } };
});

// ---- rackets

const forehand = moved([
  [0, [-3, -55], 5, [11, G], [-16, G], [-46, -14], [46, 74]],
  [26, [-8, -53], 1, [12, G], [-17, G], [-98, -72], [72, 92]],
  [46, [-1, -53], 8, [19, G], [-17, G], [10, 40], [48, 40]],
  [58, [5, -54], 11, [20, G], [-15, -6], [88, 108], [10, -10]],
  [74, [6, -56], 9, [20, G], [-13, -8], [140, 196], [-20, -44]],
  [90, [1, -56], 6, [15, G], [-15, G], [58, 96], [22, 38]],
], { reach: [19, 16] });
const returned = lazily(() => { const [x, y] = inHand(forehand(0.58), 21).tip; return flown(4.2, [[43, OUT, y - 4], [58, x + 2, y], [70, OUT, y - 10]]); });
const tennis = dressed(forehand, (J, t) => ({ grip: [0.5, 6], before: (c, s) => { racket(c, J, 21, 9.4, 6.8); ball(c, s, returned(t), 2.8); } }));

// Badminton: the shuttle is met high above the head and turns round.
const overhead = moved([
  [0, [-3, -55], 5, [12, G], [-12, G], [44, 100], [60, 86]],
  [22, [-7, -53], -4, [10, G], [-17, G], [124, 214], [122, 142]],
  [42, [-4, -56], -8, [13, -6], [-15, G], [196, 268], [112, 116]],
  [57, [3, -59], 6, [17, G], [-12, -9], [168, 172], [54, 46]],
  [73, [5, -56], 15, [18, G], [-10, -8], [82, 58], [4, 10]],
  [88, [0, -55], 8, [14, G], [-12, G], [38, 66], [40, 66]],
], { reach: [19, 16] });
const cleared = lazily(() => { const [x, y] = inHand(overhead(0.57), 23).tip; return trip([[14, OUT, -78], [57, x + 2, y, 24], [71, OUT, -64]]); });
function shuttle(c, s, t) {
  const at = cleared(t); if (!at) return;
  const next = cleared(t + 0.004) ?? at; const a = Math.atan2(next[1] - at[1], next[0] - at[0]); const [x, y] = [Math.cos(a), Math.sin(a)];
  ball(c, s, at, 2.1);
  flat(c, [[1.2, 0], [3.6, 8], [-3.6, 8], [-1.2, 0]].map(([side, back]) => [at[0] - x * back + y * side, at[1] - y * back - x * side])); c.fill();
}
const badminton = dressed(overhead, (J, t) => ({ grip: [0.5, 6], before: (c, s) => { racket(c, J, 23, 7.2, 5.6); shuttle(c, s, t); } }));

// Table tennis: low beside the table. The bat waits over the edge, drops back beside the hip and brushes up through the
// ball, which bounces on both halves. The table runs out of the picture.
const topspin = moved([
  [0, [-22, -51], 19, [-7, G], [-37, G], [34, 82], [40, 86]],
  [16, [-23, -50.5], 18, [-7, G], [-37, G], [26, 74], [42, 90]],
  [34, [-27, -48], 15, [-8, G], [-38, G], [-46, -8], [56, 98]],
  [50, [-20, -51], 20, [-7, G], [-37, G], [50, 84], [34, 72]],
  [62, [-17, -53], 21, [-7, G], [-36, -6], [84, 142], [10, 52]],
  [74, [-18, -52.5], 20, [-7, G], [-37, G], [82, 146], [16, 60]],
], { reach: [18, 15], late: 0.6 });
const rally = lazily(() => { // over the net, once on the far half, away; back over the net, once on this half, up to the bat
  const [x, y] = inHand(topspin(0.5), 11).tip; const hit = [x + 5, y]; const top = -47.4; const after = (seconds) => (seconds / 3) * 100;
  return flown(3, [[50, ...hit], [50 + after(0.52), 117, top], [50 + after(0.66), OUT + 6, -55], [150 - after(0.76), OUT + 6, -60], [150 - after(0.3), 57, top], [150, ...hit]]);
});
function table(c) {
  const [front, right, back, left] = [[27, -41], [150, -41], [150, -47], [38, -47]];
  flat(c, [front, right, back, left]); faint(c, 0.22, () => c.fill());
  straight(c, left, back); thick(c, 1.7, () => straight(c, right, front)); straight(c, front, left);
  straight(c, [42, -40], [42, 0]); straight(c, [72, -40], [72, 0]);
  flat(c, [[84, -41], [91, -47], [91, -55], [84, -49]]); faint(c, 0.3, () => c.fill()); c.stroke();
}
const tableTennis = dressed(topspin, (J, t) => ({ grip: [0.5, 6], behind: table, before: (c, s) => {
  const h = inHand(J, 11); thick(c, 1.8, () => straight(c, h.w, h.at(5)));
  c.beginPath(); c.ellipse(...h.tip, 7.2, 6.2, h.angle, 0, TAU); c.fill();
  for (let i = 7; i > 0; i -= 1) faint(c, 0.26 * (1 - i / 8), () => ball(c, s, rally(t - i * 0.006), 3 * (1 - i / 11))); // its trace
  ball(c, s, rally(t), 3.1);
} }));

// ---- clubs, bats, sticks

// Golf: both arms and the club are one long pendulum, the wrists turn the club at the top and at the end. The club is as
// long as it takes to brush the ground under the shoulders.
const swinging = moved([
  [0, [-3, -55], 26, [6, G], [-12, G], [10, 16], [14, 18]],
  [16, [-3, -55], 26, [6, G], [-12, G], [9, 14], [13, 16]],
  [40, [-5, -55], 21, [6, G], [-12, G], [-92, -128], [-84, -122]],
  [60, [-1, -55], 25, [6, G], [-12, G], [8, 12], [12, 14]],
  [76, [3, -57], 5, [6, G], [-10, -8], [112, 176], [106, 168]],
  [86, [3, -57], 4, [6, G], [-10, -8], [116, 186], [110, 178]],
], { reach: [19, 17], late: 0.5 });
let club = null;
function clubOf() {
  if (club) return club;
  const wrists = flowing([[0, 0], [16, 0], [40, 62], [54, 34], [60, 2], [70, -50], [79, -112], [87, -104], [96, -20]], 0.03);
  const address = swinging(0.08); const length = (-1.6 - address.N.w[1]) / Math.sin(inHand(address, 1).angle); const x = inHand(address, length).tip[0] + 6;
  const hit = momentOf(swinging, 0.5, 0.7, (J, t) => inHand(J, length, wrists(t)).tip[0] + 3.5 > x);
  const flight = trip([[hit, x, -2.6], [hit + 7, OUT, -60, 3], [hit + 44, OUT, -96], [hit + 44.01, x, -2.6], [hit + 100, x, -2.6]]);
  club = { wrists, length, hit, flight };
  return club;
}
const golf = dressed(swinging, (J, t) => ({ grip: [0.5, 0.5], before: (c, s) => {
  const { wrists, length, hit, flight } = clubOf(); const h = inHand(J, length, wrists(t)); const tip = [h.tip[0], Math.min(-1, h.tip[1])];
  straight(c, h.w, tip); const a = h.angle - 1.45; thick(c, 1.8, () => straight(c, tip, [tip[0] + Math.cos(a) * 5, tip[1] + Math.sin(a) * 5]));
  const after = frac(t - hit / 100); ball(c, s, flight(t), after < 0.4 ? 2.5 : 2.5 * ease((after - 0.45) / 0.12)); // the next ball grows on the ground
} }));

// Baseball: the bat turns around the body, level with the belt. Seen from the side it is long, short while it points at
// us, and long again: [percent, hands from the neck x, y, how far round, how steep].
const batting = moved([
  [0, [-3, -53], 6, [12, G], [-14, G], [0, 0], [0, 0]],
  [24, [-8, -53], 1, [7, -9], [-15, G], [0, 0], [0, 0]],
  [44, [-3, -53], 5, [18, G], [-15, G], [0, 0], [0, 0]],
  [60, [3, -54], 5, [19, G], [-14, -6], [0, 0], [0, 0]],
  [76, [5, -55], -1, [19, G], [-12, -8], [0, 0], [0, 0]],
  [90, [0, -54], 4, [15, G], [-14, G], [0, 0], [0, 0]],
], { reach: [19, 16] });
const BAT = [[4, 2, 17, 60, 10], [22, -13, 11, 14, 60], [40, -13, 11, 20, 54], [60, 19, 17, 172, 4], [76, 17, 0, 214, 34], [90, 13, 17, 134, 8]];
let batWay = null;
const withBat = dressed(batting, (J, t) => {
  batWay ??= [1, 2, 3, 4].map((i) => flowing(BAT.map((k) => [k[0], k[i]]), 0.04));
  const [x, y, round, steep] = batWay.map((f) => f(t)); const w = [J.neck[0] + x, J.neck[1] + y];
  const d = [-Math.cos(rad(round)) * Math.cos(rad(steep)), -Math.sin(rad(steep))]; const at = (r) => [w[0] + d[0] * r, w[1] + d[1] * r];
  // Seen shortened, the closer the hands are to the shoulders.
  const hold = (near, q) => armTo(J, near, q, 1, clamp((Math.hypot(q[0] - J.neck[0], q[1] - J.neck[1]) * 1.1) / (UPPER + FORE)));
  hold(true, w); hold(false, at(-4));
  return { grip: [1, 1], bat: at };
});
const batted = lazily(() => {
  const hit = momentOf(withBat, 0.5, 0.7, (J) => J.bat(28)[0] > J.neck[0] + 38); const [x, y] = withBat(hit / 100).bat(28);
  return trip([[hit - 24, OUT, y - 12], [hit, x + 3.5, y - 1, 3], [hit + 14, OUT, y - 52, 5]]);
});
const baseball = dressed(withBat, (J, t) => ({ before: (c, s) => {
  straight(c, J.bat(-6), J.bat(14)); thick(c, 2.7, () => straight(c, J.bat(15), J.bat(36))); ball(c, s, batted(t), 3);
} }));

// Floorball and hockey: low, the stick goes through both hands, the blade slides over the floor and lifts after the shot.
const stickhandling = dressed(moved([
  [0, [-9, -49], 34, [10, G], [-19, G], [30, 40], [30, 60]],
  [28, [-13, -48], 32, [6, G], [-22, G], [-14, 0], [0, 30]],
  [52, [-8, -48], 37, [14, G], [-20, G], [36, 46], [30, 60]],
  [66, [-4, -49], 34, [15, G], [-19, -7], [60, 74], [50, 80]],
  [86, [-7, -49], 34, [12, G], [-19, G], [42, 54], [40, 70]],
], { reach: [18, 16], look: 0.5 }), (J) => {
  const { w } = J.N; const tip = [w[0] + 17 + (w[0] - 20) * 0.35, Math.min(-1.5, -1.5 - Math.max(0, w[0] - 36) * 0.55)];
  const d = Math.hypot(tip[0] - w[0], tip[1] - w[1]); const at = (r) => [w[0] - ((tip[0] - w[0]) / d) * r, w[1] - ((tip[1] - w[1]) / d) * r];
  armTo(J, false, at(13));
  return { grip: [0.5, 0.5], stick: [at(16), tip] };
});
const passed = lazily(() => {
  const x = 56; const hit = momentOf(stickhandling, 0.3, 0.75, (J) => J.stick[1][0] + 10 > x - 2.9);
  return trip([[hit, x, -3], [hit + 15, OUT, -12], [hit + 34, OUT, -3], [hit + 78, x, -3, 0, 2.2], [hit + 100, x, -3]]);
});
const floorball = dressed(stickhandling, (J, t) => ({ before: (c, s) => {
  const [top, [x, y]] = J.stick; straight(c, top, [x, y]);
  thick(c, 1.7, () => { c.beginPath(); c.moveTo(x, y); c.quadraticCurveTo(x + 6, y + 0.8, x + 11, y - 3); c.stroke(); });
  ball(c, s, passed(t), 2.9);
} }));

export const BALL_SPORTS = {
  football: { pose: football, seconds: 4.8, rest: 0.64 },
  basketball: { pose: basketball, seconds: 5.3, rest: 0.5, size: 0.9 },
  volleyball: { pose: volleyball, seconds: 5.5, rest: 0.5, size: 0.9 },
  handball: { pose: handball, seconds: 5, rest: 0.5, size: 0.9 },
  rugby: { pose: rugby, seconds: 1.8, rest: 0.2, trail: [0, 1] },
  tennis: { pose: tennis, seconds: 5, rest: 0.6, size: 0.9 },
  badminton: { pose: badminton, seconds: 5, rest: 0.58, size: 0.9 },
  tableTennis: { pose: tableTennis, seconds: 5, rest: 0.5 },
  golf: { pose: golf, seconds: 6.7, rest: 0.8, size: 0.9 },
  baseball: { pose: baseball, seconds: 6.2, rest: 0.6 },
  floorball: { pose: floorball, seconds: 4.6, rest: 0.52 },
};
