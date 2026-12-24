// The movements of the picture on Training that need no ball: endurance, classes, stretching, the finished session and the
// rest day. The way poses are written is explained in score.js.
import { TAU, bird, clamp, ease, faint, frac, from, mid, rad, straight, wingbeat } from './drawing.js';
import { FORE, G, SHIN, THIGH, TORSO, UPPER, bend, chainOf, dressed, eased, flowing, headOn, loop, moved } from './score.js';
import { CRANK, backpack, bike, blade, hammock, hull, palm, pole, ski, snowboard, waterLines, withPoles } from './gear.js';
import { facing } from './lifts.js';

// ---- on foot

// Thigh from the vertical, bend of the knee, lift of the heel over one stride (shape of the usual gait curves).
const RUN = {
  hip: loop([[0, 34], [10, 29], [20, 14], [30, -2], [38, -14], [45, -12], [55, 6], [65, 27], [75, 44], [85, 48], [93, 41]]),
  knee: loop([[0, 15], [8, 32], [15, 40], [25, 32], [37, 15], [45, 34], [55, 72], [65, 101], [72, 107], [80, 88], [90, 36], [96, 15]]),
  foot: loop([[0, -8], [6, 0], [22, 4], [30, 20], [38, 46], [48, 64], [60, 72], [72, 50], [85, 8], [94, -12]]),
  stance: 0.38, fly: 5,
};
const WALK = {
  hip: loop([[0, 30], [12, 24], [25, 10], [40, -8], [50, -13], [60, -4], [70, 20], [80, 35], [88, 37]]),
  knee: loop([[0, 7], [14, 20], [28, 9], [40, 6], [50, 14], [60, 44], [70, 67], [76, 61], [86, 28], [95, 6]]),
  foot: loop([[0, -16], [7, -2], [12, 0], [35, 3], [45, 18], [55, 40], [63, 52], [75, 20], [88, -12]]),
  stance: 0.5, fly: 0,
};
function legAt(gait, u, hip) {
  const thigh = gait.hip(u); const k = from(hip, thigh, THIGH);
  return { k, a: from(k, thigh - gait.knee(u), SHIN) };
}
// Height of the hip over the ground, once per gait: from the standing foot, an arc while both feet are in the air.
function heightOf(gait) {
  const N = 48; let h = [];
  for (let i = 0; i < N; i += 1) {
    const u = (i / N) % 0.5; const { a } = legAt(gait, u, [0, 0]); const p = rad(gait.foot(u));
    h.push(a[1] + 4.6 * Math.cos(p) + Math.max(-3.4 * Math.sin(p), 7 * Math.sin(p))); // the heel or the ball of the foot
  }
  if (gait.fly) {
    for (const s of [0, N / 2]) {
      const a = Math.ceil(gait.stance * N) + s; const b = N / 2 + s; const [ha, hb] = [h[(a - 1) % N], h[b % N]];
      for (let i = a; i < b; i += 1) { const u = (i - a + 1) / (b - a + 1); h[i] = ha + (hb - ha) * u + gait.fly * 4 * u * (1 - u); }
    }
  }
  for (let r = 0; r < 2; r += 1) h = h.map((v, i) => (h[(i + N - 1) % N] + 2 * v + h[(i + 1) % N]) / 4);
  return loop(h.map((v, i) => [(i / N) * 100, v]));
}
RUN.height = heightOf(RUN); WALK.height = heightOf(WALK);

// arm and elbow: [middle, swing] in degrees; nod: how much the back moves with every step.
function stepping(t, gait, { lean: tilt, nod = 0, arm, elbow }) {
  const hip = [0, -gait.height(t)]; const lean = tilt + nod * Math.cos(TAU * 2 * t); const neck = from(hip, 180 - lean, TORSO);
  const limb = (u) => {
    const s = -Math.cos(TAU * (u - 0.02)); const up = arm[0] + arm[1] * s;
    const e = from([neck[0] + Math.cos(rad(lean)) * 2.6 * s, neck[1] + Math.sin(rad(lean)) * 2.6 * s], up, UPPER); // the shoulders turn with the arms
    return { ...legAt(gait, u, hip), e, w: from(e, up + elbow[0] + elbow[1] * s, FORE) };
  };
  return { hip, neck, head: headOn(neck, lean * 0.7), N: limb(t), F: limb(t + 0.5), lean };
}
const run = eased((t) => stepping(t, RUN, { lean: 9, nod: 1.2, arm: [2, 38], elbow: [92, 14] }), 0.045);
export const runningWith = eased((t) => stepping(t, RUN, { lean: 15, nod: 1, arm: [2, 34], elbow: [88, 12] }), 0.045);
const walk = eased((t) => stepping(t, WALK, { lean: 4, arm: [4, 24], elbow: [22, 12] }), 0.045);
const hiking = eased((t) => stepping(t, WALK, { lean: 12, arm: [14, 20], elbow: [58, 12] }), 0.045);
const hike = dressed(withPoles(hiking, 66, 9), (J) => ({
  grip: [0.5, 0.5], behind: (c) => { faint(c, 0.5, () => pole(c, J.F)); backpack(c, J); }, before: (c) => pole(c, J.N),
}));

// ---- on wheels, skis and boards

function riding(t) {
  const hip = [-16, -66 - 0.5 * Math.cos(TAU * 2 * t)]; const neck = [11.5, -87.5]; const w = [30, -61.5]; const e = bend(neck, w, UPPER, FORE, 1);
  const limb = (u) => {
    const a = u * TAU; const pedal = [CRANK[0] + Math.cos(a) * 9.5, CRANK[1] + Math.sin(a) * 9.5];
    const p = rad(14 + 12 * Math.sin(a - 2.4)); // the foot on the pedal, heel up and down
    const ankle = [pedal[0] - 5 * Math.cos(p) + 5.4 * Math.sin(p), pedal[1] - 5 * Math.sin(p) - 5.4 * Math.cos(p)];
    return { k: bend(hip, ankle, THIGH, SHIN, -1), a: ankle, pedal, e, w };
  };
  return { hip, neck, head: [23, -99], N: limb(t), F: limb(t + 0.5), lean: 48, bow: 3.6 };
}
const ride = dressed(eased(riding, 0.02), (J) => ({ grip: [2, 2], reach: [14, 12], knees: 0.92, behind: (c, s) => bike(c, s, J) }));

function skiing(t) {
  const legOf = (u) => { const s = Math.cos(TAU * u); return { thigh: 8 + 27 * s, knee: 27 + 11 * s - 10 * Math.sin(TAU * u) }; };
  const [near, far] = [legOf(t), legOf(t + 0.5)];
  const low = (l) => THIGH * Math.cos(rad(l.thigh)) + SHIN * Math.cos(rad(l.thigh - l.knee)) + 4.6;
  const hip = [-4, -Math.max(low(near), low(far)) - 1.6]; const lean = 27; const neck = from(hip, 180 - lean, TORSO);
  const limb = (l, u) => {
    const k = from(hip, l.thigh, THIGH); const s = -Math.cos(TAU * u); const e = from(neck, 16 + 48 * s, UPPER);
    return { k, a: from(k, l.thigh - l.knee, SHIN), e, w: from(e, 48 + 74 * s, FORE) };
  };
  return { hip, neck, head: headOn(neck, 14), N: limb(near, t), F: limb(far, t + 0.5), lean };
}
const crossCountry = dressed(withPoles(eased(skiing, 0.045), 72, 7), (J) => ({
  grip: [0.5, 0.5], behind: (c) => { faint(c, 0.5, () => { ski(c, J.F); pole(c, J.F); }); ski(c, J.N); }, before: (c) => pole(c, J.N),
}));

// Down the slope on a board: the whole body leans from one curve into the next.
const downhill = dressed(moved([
  [0, [-3, -47], 13, [15, -10], [-14, -5], [76, 66], [-84, -98]],
  [25, [-2, -40], 24, [15, -8], [-14, -7], [88, 82], [-62, -80]],
  [50, [-5, -48], 6, [15, -5], [-14, -10], [104, 98], [-72, -64]],
  [75, [-2, -41], 22, [15, -7], [-14, -8], [82, 74], [-86, -96]],
], { sides: [-1, 1], reach: [20, 18], knees: 0.92 }), (J, t) => ({ behind: (c, s) => snowboard(c, s, J, t) }));

// Long gliding steps, low over the ice.
const skate = dressed(moved([
  [0, [-6, -44], 47, [2, G], [-12, G], [-64, -78], [62, 96]],
  [22, [-4, -43], 49, [4, G], [-45, -8], [-58, -72], [70, 104]],
  [36, [-5, -44], 48, [3, G], [-36, -17], [-20, -10], [26, 50]],
  [50, [-6, -44], 47, [-12, G], [2, G], [62, 96], [-64, -78]],
  [72, [-4, -43], 49, [-45, -8], [4, G], [70, 104], [-58, -72]],
  [86, [-5, -44], 48, [-36, -17], [3, G], [26, 50], [-20, -10]],
], { reach: [19, 17], knees: 0.92, look: 0.72 }), (J) => ({ behind: (c) => { faint(c, 0.5, () => blade(c, J.F)); blade(c, J.N); } }));

// ---- on the water

const LIFT = 13; // the swimmer lies a little above the ground, so that the arm in the water is still seen
function swimming(t) {
  const hip = [-14, -1.5 - LIFT]; const neck = [20, -4 - LIFT]; const kick = Math.sin(TAU * 3 * t);
  const arm = (u) => {
    const a = frac(u) * TAU; const back = ease((Math.sin(a - Math.PI) + 0.25) / 1.25); const pull = ease((Math.sin(a) + 0.25) / 1.25);
    const e = [neck[0] + Math.cos(a) * UPPER, neck[1] + Math.sin(a) * UPPER * (0.72 - 0.2 * Math.sin(a))]; const b = a + 1.95 * back + 0.7 * pull;
    return { e, w: [e[0] + Math.cos(b) * FORE, e[1] + Math.sin(b) * FORE * (0.75 - 0.2 * Math.sin(b))] };
  };
  const leg = (s) => { const a = 90 - 7 * s; const k = from(hip, -a, THIGH); return { k, a: from(k, -(a + 5 + 7 * s), SHIN) }; };
  return { hip, neck, head: [34.5, -5.5 - 1.2 * Math.sin(TAU * t) - LIFT], N: { ...leg(kick), ...arm(t) }, F: { ...leg(-kick), ...arm(t + 0.5) }, lean: 85 };
}
const swim = dressed(eased(swimming, 0.03), (J, t) => ({ knees: 0.7, behind: (c) => waterLines(c, t * 0.5, -8) }));

function rowing(t) {
  const drive = 0.42; const go = t < drive ? t / drive : 1 - (t - drive) / (1 - drive);
  const legs = ease(go / 0.7); const back = ease((go - 0.3) / 0.55); const arms = ease((go - 0.55) / 0.45);
  const foot = [31, -9]; const hip = [foot[0] - 27 - 27 * legs, -9.5]; const lean = 24 - 44 * back; const neck = from(hip, 180 - lean, TORSO);
  const inWater = ease((0.47 - Math.abs(t - 0.21) * 2) / 0.12); const w = [neck[0] + 34 - 23 * arms, -20.6 - 4.2 * inWater];
  const limb = () => ({ k: bend(hip, foot, THIGH, SHIN, -1), a: [...foot], e: bend(neck, w, UPPER, FORE, 1), w: [...w] });
  return { hip, neck, head: headOn(neck, lean * 0.6), N: limb(), F: limb(), lean, bow: 2.4 + lean * 0.05 };
}
const LOCK = [14, -14]; // where the oar lies on the boat: one straight line from the hand through it to the blade
const boat = dressed(eased(rowing, 0.03), (J, t) => ({
  grip: [0.5, 0.5], reach: [9, 7], knees: 0.7, boat: true,
  behind: (c) => { hull(c, [[-84, -5], [98, -5], [50, 4, 6, 4], [-50, 4, -84, -5]]); waterLines(c, t, 7); },
  before: (c) => {
    const { w } = J.N; const end = [LOCK[0] - (w[0] - LOCK[0]) * 1.45, LOCK[1] - (w[1] - LOCK[1]) * 1.45];
    const a = Math.atan2(end[1] - LOCK[1], end[0] - LOCK[0]); straight(c, w, end);
    c.beginPath(); c.ellipse(...end, 3 + 5.5 * Math.abs(Math.cos(a)), 2.6, a, 0, TAU); c.fill();
    c.beginPath(); c.arc(...LOCK, 1.8, 0, TAU); c.fill();
  },
}));

// Kayak: both hands on one paddle, one blade after the other goes into the water.
function paddle(t) {
  const beat = Math.cos(TAU * 2 * t); const hip = [-14, -9]; const lean = 9 + 3 * beat; const neck = from(hip, 180 - lean, TORSO);
  const m = [neck[0] + 21 + 3 * beat, neck[1] + 13]; const tilt = 0.62 * Math.sin(TAU * t); const d = [Math.cos(tilt), Math.sin(tilt)];
  const wide = 0.62 + 0.2 * Math.cos(TAU * t) ** 2; const foot = [43, -7];
  const limb = (s) => {
    const w = [m[0] + s * d[0] * 13 * wide, m[1] + s * d[1] * 15];
    return { k: bend(hip, foot, THIGH, SHIN, -1), a: foot, e: bend(neck, w, UPPER, FORE, 1), w };
  };
  const [N, F] = [limb(1), limb(-1)]; const head = headOn(neck, lean * 0.5);
  const at = (r) => [m[0] + d[0] * r * 0.82, m[1] + d[1] * r];
  return {
    hip, neck, head, N, F, lean, reach: [3, 2], knees: 0.95, grip: [1, 1], chain: chainOf(hip, neck, head, N, F, [mid(hip, neck, 0.35), mid(hip, neck, 0.7)]),
    behind: (c) => {
      straight(c, at(-40), at(40));
      for (const r of [-47, 47]) { c.beginPath(); c.ellipse(...at(r), 8, 3, Math.atan2(d[1], d[0] * 0.82), 0, TAU); c.stroke(); }
      c.beginPath(); c.moveTo(-74, -5); c.quadraticCurveTo(-40, -8, -22, -7); c.moveTo(10, -7); c.quadraticCurveTo(48, -8, 84, -7);
      c.quadraticCurveTo(46, 5, 4, 5); c.quadraticCurveTo(-44, 5, -74, -5); c.stroke();
      waterLines(c, t, 8);
    },
  };
}

// ---- classes, climbing, stretching

// Boxing: a quick straight left, a long right, a small bounce in between.
const box = moved([
  [0, [-3, -53], 7, [15, G], [-15, G], [28, 152], [36, 148]],
  [14, [2, -52.5], 11, [17, G], [-14, G], [84, 91], [24, 150]],
  [28, [-3, -54], 6, [15, G], [-15, G], [26, 152], [32, 150]],
  [44, [-5, -52], 3, [15, G], [-15, G], [28, 154], [14, 146]],
  [58, [6, -51.5], 16, [16, G], [-12, -6], [18, 152], [86, 90]],
  [76, [-2, -54], 7, [15, G], [-15, G], [26, 152], [34, 150]],
], { reach: [19, 16], knees: 0.86 });

// Climbing, seen from behind: the wall glides down, hands and feet hold on, then reach for the next hold.
const STEP = 46;
function climb(t) {
  const hold = (u, top, grip = 0.68) => { // [height, how far the hand is off the wall]
    const v = frac(u); if (v < grip) return [top + STEP * (v - grip / 2), 0];
    const w = (v - grip) / (1 - grip); return [top + STEP * (grip / 2 + (1 - grip) * w - ease(w)), Math.sin(w * Math.PI)];
  };
  const hip = [2.6 * Math.sin(TAU * (t - 0.09)), -57]; const lean = 4 * Math.sin(TAU * (t + 0.05)); const neck = from(hip, 180 + lean, TORSO);
  const limb = (s, u) => {
    const [hand, off] = hold(u, -116); const [foot, away] = hold(u + 0.5, -22); const w = [s * (19 - 3 * off), hand]; const a = [s * (13 + 5 * away), foot];
    return { k: bend(hip, a, THIGH, SHIN, -s), a, e: bend(neck, w, UPPER, FORE + 3, s), w };
  };
  const [N, F] = [limb(1, t), limb(-1, t + 0.5)]; const head = from(neck, 180 + lean * 1.5, 14);
  const holds = (c, x, top, u, size, turn) => {
    for (let i = -3; i <= 3; i += 1) {
      const y = top + STEP * (frac(u) - 0.34 + i); if (y < -146 || y > 4) continue;
      faint(c, Math.max(0, Math.min(1, (y + 146) / 14, (4 - y) / 10)), () => { c.beginPath(); c.ellipse(x, y, size, 3, turn, 0, TAU); c.fill(); });
    }
  };
  return {
    hip, neck, head, N, F, lean: 0, reach: [12, 10], knees: 0.95, grip: [2, 2], chain: chainOf(hip, neck, head, N, F, [mid(hip, neck, 0.35), mid(hip, neck, 0.7)]),
    behind: (c) => { holds(c, 19, -114, t, 6.1, 0.1); holds(c, -19, -114, t + 0.5, 5.6, -0.1); holds(c, 13, -17, t + 0.5, 6.4, 0); holds(c, -13, -17, t, 5.8, 0.12); },
  };
}

// Tree pose: the arms rise, meet over the head and open again.
const mat = (from, to) => (c) => straight(c, [from, 1.4], [to, 1.4]);
const yoga = dressed(moved([
  [0, [0, -59.5], 0, [1, G], [3, -33], [150, 205], [-150, -205]],
  [30, [0.6, -59.7], 1.4, [1, G], [3, -33.4], [148, 206], [-148, -206]],
  [55, [-0.4, -59.3], -1, [1, G], [3, -32.6], [98, 92], [-98, -92]],
  [75, [0, -59.5], 0, [1, G], [3, -33], [106, 104], [-106, -104]],
], { sides: [-1, 1], reach: [19, 6], knees: 0.95, round: 0 }), () => ({ behind: mat(-34, 36) }));

function stretching(t) {
  const b = 0.5 - 0.5 * Math.cos(TAU * t); const hip = [-2 + 7 * b, -33 + 3.5 * b]; const a = [25, G]; const lean = 6 - 15 * b; const neck = from(hip, 180 - lean, TORSO);
  const arm = (up) => { const e = from(neck, up, UPPER); return { e, w: from(e, up + 6 - 4 * b, FORE) }; }; const up = 158 + 24 * b;
  const N = { k: [-24, G], a: [-51, -4.8], ...arm(up) }; const F = { k: bend(hip, a, THIGH, SHIN, -1), a, ...arm(up - 5) };
  return { hip, neck, head: headOn(neck, lean - 4 - 8 * b), N, F, lean, bow: -1.4, swapLegs: true };
}
const stretch = dressed(stretching, () => ({ behind: mat(-60, 56) }));

// Skipping: the rope runs from hand to hand, under the feet at the top of the jump and over the head on the ground.
function skipping(t) {
  const beat = Math.cos(TAU * 2 * t); const up = 7.5 * (0.5 - 0.5 * beat) - 1.6; const hip = [0, -59.5 - up]; const chest = [0, hip[1] - 33];
  return facing(hip, chest, { stand: 5.5, air: -Math.max(0, up) - 0.4 * Math.exp(-up * up), hand: (s) => [s * (28.5 + beat), chest[1] + 19 + 1.2 * Math.sin(TAU * 2 * t)] });
}
const skip = dressed(eased(skipping, 0.035), (J, t) => {
  const [l, r] = [J.L.w, J.R.w]; const y = (l[1] + r[1]) / 2; const q = Math.cos(TAU * (2 * t + 0.5)); const x = 5 + 9 * Math.abs(q);
  const deep = y + (q > 0 ? 0.6 - y : 60) * q * 1.333;
  const rope = (c) => { c.beginPath(); c.moveTo(...l); c.bezierCurveTo(l[0] - x, deep, r[0] + x, deep, ...r); c.stroke(); };
  return { grip: [0.5, 0.5], [Math.sin(TAU * (2 * t + 0.5)) < 0 ? 'before' : 'behind']: rope };
});

// Dancing, one phrase: gather low, open wide leaning back, rise and turn once on one foot, then one long line from the
// hand to the toe behind.
const phrase = moved([
  [0, [-6, -53], 7, [8, G], [-14, G], [24, 74], [6, 58]],
  [17, [-10, -54], -22, [34, -6.5], [-14, G], [146, 192], [-70, -92]],
  [33, [2, -59], 2, [4, G], [2, -20], [92, 134], [-104, -134]],
  [43, [4, -63], 0, [4, -7], [9, -33], [146, 204], [-146, -204]],
  [57, [4, -63], 0, [4, -7], [9, -33], [148, 206], [-148, -206]],
  [66, [4, -60], 8, [-12, -18], [9, G], [118, 140], [-100, -128]],
  [76, [5, -61.4], 25, [-45, -50], [9, G], [128, 118], [-62, -74]],
  [86, [5, -61], 24, [-44, -47], [9, G], [122, 110], [-58, -68]],
  [95, [-2, -55], 11, [-8, -12], [2, G], [58, 84], [-22, 10]],
], { reach: [19, 15], soft: 0.036, arch: flowing([[0, 1.5], [17, -5], [34, 0], [48, 0], [62, 0], [75, -5], [86, -4], [94, 1]], 0.03) });
function dance(t) {
  const J = phrase(t); const u = clamp((t - 0.335) / 0.32); const turn = TAU * u ** 3 * (u * (6 * u - 15) + 10);
  if (turn < 0.001 || turn > TAU - 0.001) return J;
  // The turn is a real one: every point goes around the standing foot, `out` = how far it is to the side of the body.
  const [co, si] = [Math.cos(turn), Math.sin(turn)]; const go = ([x, y], out = 0) => [4 + (x - 4) * co + out * si, y];
  const limb = ({ k, a, e, w }, knee, foot, elbow, hand) => ({ k: go(k, knee), a: go(a, foot), e: go(e, elbow), w: go(w, hand) });
  const [hip, neck, head] = [J.hip, J.neck, J.head].map((q) => go(q)); const N = limb(J.N, 2, 0, 13, 5); const F = limb(J.F, -13, -3, -13, -5);
  return { ...J, hip, neck, head, N, F, chain: chainOf(hip, neck, head, N, F, J.chain.spine.slice(1, 3).map((q) => go(q))) };
}

// A sport nobody has drawn yet: a person who gathers, opens the arms and lets a bird go.
const opening = moved([
  [0, [0, -56], 2, [9, G], [-9, G], [16, 30], [-10, 6]],
  [20, [-3, -51], 13, [9, G], [-10, G], [22, 104], [14, 98]],
  [34, [-3, -50.5], 13, [9, G], [-10, G], [26, 112], [16, 104]],
  [54, [3, -60], -7, [9, -7], [-8, -9], [136, 160], [-104, -128]],
  [66, [3, -60], -8, [9, -7], [-8, -9], [138, 160], [-108, -134]],
  [84, [1, -57], -1, [9, G], [-9, G], [84, 92], [-60, -62]],
], { reach: [19, 16], curve: 1.2, soft: 0.045 });
const LEAVES = 0.53; // the moment the bird leaves the hand
const unknown = dressed(opening, (J, t) => ({ grip: [6, 6], before: (c, s) => {
  const there = clamp((t - 0.22) / 0.76); const off = clamp((t - LEAVES) / 0.45); if (!there) return;
  const size = 8.4 * ease(there * 7) * (1 - ease((off - 0.72) / 0.28)); if (size < 0.4) return;
  const home = palm((off ? opening(LEAVES) : J).N, 9); const turn = ease(off * 4); const d = [0.75 - 1.7 * turn, -0.6 + 0.5 * turn]; const n = Math.hypot(...d);
  const x = home[0] - 150 * off ** 1.35 + 14 * Math.sin(Math.min(1, off * 3) * Math.PI); const y = home[1] - 25 * Math.sin(off ** 0.7 * Math.PI * 0.9) + 8 * off;
  c.fillStyle = s.colours.accent; c.beginPath(); bird(c, x, y, size, d[0] / n, d[1] / n, off ? wingbeat(t * 40) : 0.75 + 0.2 * Math.sin(t * 40), 0.3); c.fill();
} }));

// ---- when the training is done, and when there is none

function cheering(t) {
  const beat = Math.cos(TAU * 2 * t); const hop = 7 * (0.5 - 0.5 * beat) ** 1.6; const hip = [2.2 * Math.sin(TAU * t), -60 - hop + 2.4 * (0.5 + 0.5 * beat)];
  const chest = [0, hip[1] - 33]; const wave = Math.sin(TAU * t) * 5;
  return facing(hip, chest, { stand: 11 + hop * 0.5, air: -hop, hand: (s) => [s * (22 - (1.5 * hop) / 7) + wave, chest[1] - 24 - hop * 0.9 - s * wave * 0.5] });
}
const RESTING = {
  legs: [[[6, -25], [23, -45], [42, -38]], [[6, -25], [18, -40], [38, -34]]], arms: [[[-22, -36], [-38, -27], [-46, -40]], [[-22, -36], [-8, -27], [4, -30]]],
  spine: [[6, -25], [-6, -24], [-16, -29], [-23, -36]], head: [-35, -41], up: [-23, -36],
};
const inHammock = () => ({ chain: RESTING, behind: hammock });

export const OTHER_SPORTS = {
  run: { pose: run, seconds: 1.8, rest: 0.2, trail: [1, 1] },
  walk: { pose: walk, seconds: 2.4, rest: 0, trail: [1, 1] },
  hike: { pose: hike, seconds: 2.6, rest: 0, trail: [0, 0.7] },
  ride: { pose: ride, seconds: 2.2, rest: 0.12, speed: 52 },
  swim: { pose: swim, seconds: 4.6, rest: 0.8, size: 1.22, trail: [1, 1] },
  row: { pose: boat, seconds: 4.8, rest: 0.16, size: 1.12 },
  paddle: { pose: paddle, seconds: 5, rest: 0.2 },
  ski: { pose: crossCountry, seconds: 2.9, rest: 0 },
  downhill: { pose: downhill, seconds: 6.5, rest: 0.25, trail: [0.6, 0] },
  skate: { pose: skate, seconds: 5.3, rest: 0.22, trail: [0.6, 0.3] },
  climb: { pose: climb, seconds: 7.7, rest: 0.1 },
  box: { pose: box, seconds: 4.8, rest: 0.58 },
  dance: { pose: dance, seconds: 9.4, rest: 0.79, size: 0.92, trail: [0.6, 0.4] },
  yoga: { pose: yoga, seconds: 14.4, rest: 0.1, trail: [0.5, 0] },
  stretch: { pose: stretch, seconds: 12, rest: 0.5, trail: [1, 1] },
  skip: { pose: skip, seconds: 2.8, rest: 0.13, trail: [0, 0.8] },
  unknown: { pose: unknown, seconds: 7.8, rest: 0.6, size: 0.94 },
  empty: { pose: inHammock, seconds: 3.6, rest: 0, circleOnly: true }, // only the circle and its birds
  done: { pose: cheering, seconds: 4.8, rest: 0.25, trail: [1, 1] },
  rest: { pose: inHammock, seconds: 4.8, rest: 0.25 },
};
