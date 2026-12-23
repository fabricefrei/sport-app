// The movements for the picture on Training (components/sport-art.js): where every joint is, for each sport and moment.
// x to the right (the way the figure looks), y up from the ground is negative; about 115 units tall.
// From the side: { hip, neck, head, N, F } with the near and the far limbs { k, a, p, e, w } = knee, ankle, how far the
// heel is lifted (degrees), elbow, wrist. From the front: { front: true, hip, chest, head, L, R } with { h, k, a, s, e, w }.
export const rad = (d) => (d * Math.PI) / 180;
export const from = ([x, y], deg, len) => [x + Math.sin(rad(deg)) * len, y + Math.cos(rad(deg)) * len];
export const mid = (a, b, u) => [a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u];
export const ease = (u) => { const v = Math.max(0, Math.min(1, u)); return v * v * (3 - 2 * v); };
export const TAU = Math.PI * 2;
const THIGH = 29; const SHIN = 28; const TORSO = 34; const UPPER = 18.5; const FORE = 16.5;

// The joint between two ends; side 1 or -1 says to which side it bends.
function bend([ax, ay], [bx, by], one, two, side) {
  const d = Math.min(Math.hypot(bx - ax, by - ay), one + two - 0.01);
  const a = Math.atan2(by - ay, bx - ax) + side * Math.acos(Math.max(-1, Math.min(1, (one * one + d * d - two * two) / (2 * one * d))));
  return [ax + Math.cos(a) * one, ay + Math.sin(a) * one];
}
// A closed smooth curve through [percent of the cycle, value].
function loop(points) {
  const n = points.length; const at = (i) => [points[((i % n) + n) % n][0] + Math.floor(i / n) * 100, points[((i % n) + n) % n][1]];
  const slope = (i) => { const [x0, y0] = at(i - 1); const [x1, y1] = at(i + 1); return (y1 - y0) / (x1 - x0); };
  return (t) => {
    let x = (((t % 1) + 1) % 1) * 100; if (x < points[0][0]) x += 100;
    let i = n - 1; while (points[i][0] > x) i -= 1;
    const [x0, y0] = at(i); const [x1, y1] = at(i + 1); const h = x1 - x0; const u = (x - x0) / h;
    return (2 * u ** 3 - 3 * u * u + 1) * y0 + (u ** 3 - 2 * u * u + u) * h * slope(i) + (-2 * u ** 3 + 3 * u * u) * y1 + (u ** 3 - u * u) * h * slope(i + 1);
  };
}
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
const turnPoint = ([x, y], deg) => [x * Math.cos(rad(deg)) - y * Math.sin(rad(deg)), x * Math.sin(rad(deg)) + y * Math.cos(rad(deg))];
export const footPoint = (a, p, x, y) => { const [dx, dy] = turnPoint([x, y], p); return [a[0] + dx, a[1] + dy]; };
const sole = (a, p) => Math.max(footPoint(a, p, -3.4, 4.6)[1], footPoint(a, p, 7, 4.6)[1]);

function legAt(gait, u, hip) {
  const th = gait.hip(u); const k = from(hip, th, THIGH); const a = from(k, th - gait.knee(u), SHIN);
  return { k, a, p: gait.foot(u) };
}
// Height of the hip over the ground, once per gait: from the standing foot, an arc while both feet are in the air.
for (const g of [RUN, WALK]) {
  const N = 48; const h = [];
  for (let i = 0; i < N; i += 1) { const u = (i / N) % 0.5; const l = legAt(g, u, [0, 0]); h.push(sole(l.a, l.p)); }
  if (g.fly) {
    for (const s of [0, N / 2]) {
      const a = Math.ceil(g.stance * N) + s; const b = N / 2 + s; const ha = h[(a - 1) % N]; const hb = h[b % N];
      for (let i = a; i < b; i += 1) { const u = (i - a + 1) / (b - a + 1); h[i] = ha + (hb - ha) * u + g.fly * 4 * u * (1 - u); }
    }
  }
  const soft = (l) => l.map((v, i) => (l[(i + N - 1) % N] + 2 * v + l[(i + 1) % N]) / 4);
  g.height = loop(soft(soft(h)).map((v, i) => [(i / N) * 100, v]));
}
function headOn(neck, lean, len = 14.5) { return from(neck, 180 - lean, len); }

function stepping(t, g, o) {
  const hip = [0, -g.height(t)]; const lean = o.lean + (o.nod ?? 0) * Math.cos(TAU * 2 * t);
  const neck = from(hip, 180 - lean, TORSO);
  const armOf = (u) => {
    const s = -Math.cos(TAU * (u - 0.02)); const up = o.arm[0] + o.arm[1] * s; const s2 = [neck[0] + Math.cos(rad(lean)) * 2.6 * s, neck[1] + Math.sin(rad(lean)) * 2.6 * s]; const e = from(s2, up, UPPER); // the shoulders turn with the arms
    return { e, w: from(e, up + o.elbow[0] + o.elbow[1] * s, FORE), s, s2 };
  };
  const N = { ...legAt(g, t, hip), ...armOf(t) }; const F = { ...legAt(g, t + 0.5, hip), ...armOf(t + 0.5) };
  const pose = { hip, neck, head: headOn(neck, lean * 0.7), N, F, lean, sway: Math.sin(TAU * 2 * t) };
  if (o.poles) {
    for (const x of [N, F]) {
      const a = 20 - 17 * x.s; const tip = from(x.w, -a, o.poles);
      const cut = Math.min(1, (0.5 - x.w[1]) / (tip[1] - x.w[1]) || 1); x.pole = mid(x.w, tip, Math.min(1, cut));
    }
  }
  return pose;
}

export const CRANK = [-4, -20];
export const WHEEL = 21;
function riding(t) {
  const hip = [-16, -66 - 0.5 * Math.cos(TAU * 2 * t)]; const neck = [11.5, -87.5]; const grip = [30, -61.5];
  const legOf = (u) => {
    const a = u * TAU; const pedal = [CRANK[0] + Math.cos(a) * 9.5, CRANK[1] + Math.sin(a) * 9.5];
    const p = 14 + 12 * Math.sin(a - 2.4); const off = turnPoint([5, 5.4], p); const an = [pedal[0] - off[0], pedal[1] - off[1]];
    return { k: bend(hip, an, THIGH, SHIN, -1), a: an, p, pedal };
  };
  const arm = { e: bend(neck, grip, UPPER, FORE, 1), w: grip };
  return { hip, neck, head: [23, -99], N: { ...legOf(t), ...arm }, F: { ...legOf(t + 0.5), ...arm }, lean: 48, bike: t, face: 14 };
}

// Water sports: y = 0 is the water.
function swimming(t) {
  const roll = Math.sin(TAU * t); const hip = [-14, -1.5]; const neck = [20, -4];
  const armOf = (u) => {
    const a = (((u % 1) + 1) % 1) * TAU; const back = a > Math.PI ? Math.sin(a - Math.PI) : 0; const pull = a < Math.PI ? Math.sin(a) : 0;
    const e = [neck[0] + Math.cos(a) * UPPER, neck[1] + Math.sin(a) * UPPER * 0.92]; const b = a + 1.95 * back + 0.7 * pull;
    return { e, w: [e[0] + Math.cos(b) * FORE, e[1] + Math.sin(b) * FORE] };
  };
  const legOf = (s) => { const a = 90 - 7 * s; const k = from(hip, -a, THIGH); return { k, a: from(k, -(a + 5 + 7 * s), SHIN), p: 184 }; };
  const kick = Math.sin(TAU * 3 * t);
  return { hip, neck, head: [34.5, -5.5 - 1.2 * roll], N: { ...legOf(kick), ...armOf(t) }, F: { ...legOf(-kick), ...armOf(t + 0.5) }, lean: 85, swim: true, face: 40, cap: true, splash: [(t + 0.985) % 1, (t + 0.485) % 1] };
}
function rowing(t) {
  const drive = 0.42; const go = t < drive ? t / drive : 1 - (t - drive) / (1 - drive);
  const legs = ease(go / 0.7); const back = ease((go - 0.3) / 0.55); const arms = ease((go - 0.55) / 0.45);
  const foot = [31, -9]; const hip = [foot[0] - 27 - 27 * legs, -9.5]; const lean = 24 - 44 * back; const neck = from(hip, 180 - lean, TORSO);
  const reach = 34 - 23 * arms; const w = [neck[0] + reach, -27 + 2 * arms];
  const leg = { k: bend(hip, foot, THIGH, SHIN, -1), a: foot, p: -28 }; const arm = { e: bend(neck, w, UPPER, FORE, 1), w };
  return { hip, neck, head: headOn(neck, lean * 0.6), N: { ...leg, ...arm }, F: { ...leg, ...arm }, lean, boat: { w, wet: t < drive, seat: hip[0] } };
}
function skiing(t) {
  const legOf = (u) => {
    const s = Math.cos(TAU * u); const th = 8 + 27 * s; const kn = 27 + 11 * s - 10 * Math.sin(TAU * u);
    return { th, kn, p: s < 0 ? 34 * (-s) ** 1.5 : 0 };
  };
  const a = legOf(t); const b = legOf(t + 0.5);
  const low = (l) => THIGH * Math.cos(rad(l.th)) + SHIN * Math.cos(rad(l.th - l.kn)) + 4.6; const y = Math.max(low(a), low(b));
  const hip = [-4, -y - 1.6]; const lean = 27; const neck = from(hip, 180 - lean, TORSO);
  const make = (l, u) => {
    const k = from(hip, l.th, THIGH); const an = from(k, l.th - l.kn, SHIN); const s = -Math.cos(TAU * u); const e = from(neck, 16 + 48 * s, UPPER); const w = from(e, 16 + 48 * s + 32 + 26 * s, FORE);
    const tip = from(w, -(38 - 26 * s), 58); const cut = Math.min(1, -w[1] / (tip[1] - w[1]));
    return { k, a: an, p: l.p, e, w, s, pole: mid(w, tip, Math.min(1, cut)), ski: l.p * 0.42 };
  };
  return { hip, neck, head: headOn(neck, 14), N: make(a, t), F: make(b, t + 0.5), lean, sway: Math.sin(TAU * 2 * t), hat: true };
}
// One repetition: down, short hold, up, short hold.
const rep = (t) => (t < 0.4 ? ease(t / 0.4) : t < 0.48 ? 1 : t < 0.84 ? 1 - ease((t - 0.48) / 0.36) : 0);

const front = (hip, chest, o) => {
  const side = (s) => {
    const h = [hip[0] + s * 5.4, hip[1]]; const sh = [chest[0] + s * 12.2, chest[1]]; const a = [s * o.stand, (o.air ?? 0) - 4.4]; const w = o.hand(s);
    return { h, k: o.knee ? o.knee(s, h, a) : bend(h, a, THIGH - 1, SHIN - 1, -s), a, s: sh, e: o.elbow ? o.elbow(s, sh, w) : bend(sh, w, UPPER, FORE, s), w };
  };
  return { front: true, hip, chest, head: [chest[0], chest[1] - 18.5], L: side(-1), R: side(1), turn: o.turn ?? 12 };
};
const GYM = {
  squat(t) {
    const d = rep(t); const hip = [0, -60 + 30 * d]; const chest = [0, hip[1] - 33 + 3 * d]; const bar = chest[1] - 3;
    const knee = (s, h, a) => { const y = (h[1] + a[1]) / 2; return [s * (10.5 + 14 * d), y - 2 * d]; };
    return { ...front(hip, chest, { stand: 14, knee, hand: (s) => [s * 23, bar + 0.5], elbow: (s, sh) => [sh[0] + s * 9.5, sh[1] + 14 - 2 * d] }), bar: [0, bar], barBehind: true };
  },
  press(t) {
    const u = 1 - rep(t); const hip = [0, -61 + 3 * u * (1 - u)]; const chest = [0, hip[1] - 33]; const bar = chest[1] - 5 - 33 * u;
    return { ...front(hip, chest, { stand: 11, hand: (s) => [s * 20, bar] }), bar: [0, bar] };
  },
  pull(t) {
    const u = 1 - rep(t); const bar = -132; const chest = [0, bar + 36 - 27 * u + 1]; const hip = [0, chest[1] + 34];
    const p = front(hip, chest, { stand: 6, hand: (s) => [s * 23, bar + 1], elbow: (s, sh, w) => bend(sh, w, UPPER + 1, FORE + 1, s) });
    for (const s of ['L', 'R']) { const q = s === 'L' ? -1 : 1; p[s].k = [q * 6.5, hip[1] + 27]; p[s].a = [q * 4.5, hip[1] + 47 + 2 * u]; } p.turn = 55;
    return { ...p, rig: bar };
  },
  hinge(t) {
    const d = rep(t); const a = [0, -4.6]; const k = from(a, 180 - (3 + 5 * d), SHIN); const hip = from(k, 180 + (3 + 24 * d), THIGH); const lean = 4 + 66 * d;
    const neck = from(hip, 180 - lean, TORSO); const w = [Math.min(neck[0] + 1, neck[0]) * (1 - d) + (9 + 2 * d) * d + 7 * (1 - d), neck[1] + UPPER + FORE - 1.2]; const arm = { e: bend(neck, w, UPPER, FORE, 1), w };
    const off = [-3, -1.2]; const far = (p) => [p[0] + off[0], p[1] + off[1]];
    return { hip, neck, head: headOn(neck, lean * 0.86), N: { k, a, p: 0, ...arm }, F: { k: far(k), a: far(a), p: 0, e: far(arm.e), w: far(w) }, lean, face: lean * 0.6, plate: w };
  },
  bench(t) {
    const d = rep(t); const hip = [15, -29]; const neck = [-19, -31]; const w = [-13 + 3 * d - 3, -66 + 24 * d]; const a = [45, -4.6];
    const arm = { e: bend(neck, w, UPPER, FORE, 1), w }; const leg = { k: bend(hip, a, THIGH, SHIN, -1), a, p: 0 };
    return { hip, neck, head: [-34, -32.5], N: { ...leg, ...arm }, F: { ...leg, k: mid(leg.k, [leg.k[0] - 4, leg.k[1] - 1], 1), a: [41, -5.8], ...arm }, lean: -87, face: -90, plate: w, bench: true };
  },
};
function stretching(t) {
  const b = 0.5 - 0.5 * Math.cos(TAU * t); const hip = [-2 + 7 * b, -33 + 3.5 * b]; const a = [25, -4.6]; const kb = [-24, -4.6];
  const lean = 6 - 15 * b; const neck = from(hip, 180 - lean, TORSO); const up = 158 + 24 * b; const e = from(neck, up, UPPER); const w = from(e, up + 6 - 4 * b, FORE);
  const k = bend(hip, a, THIGH, SHIN, -1); const F = { e: from(neck, up - 5, UPPER), w: from(from(neck, up - 5, UPPER), up + 1 - 4 * b, FORE) };
  return { hip, neck, head: headOn(neck, lean - 4 - 8 * b), N: { k: kb, a: [kb[0] - 27, -4.8], p: 92, e, w }, F: { k, a, p: 0, ...F }, lean, face: -8 - 14 * b, swapLegs: true };
}
function skipping(t) {
  const up = 4.6 * Math.abs(Math.sin(TAU * (t))) ** 1.2; const hip = [0, -59.5 - up]; const chest = [0, hip[1] - 33];
  const p = front(hip, chest, { stand: 5.5, air: -up, hand: (s) => [s * (28.5 + Math.cos(TAU * 2 * t)), chest[1] + 19 + 1.2 * Math.sin(TAU * 2 * t)] });
  return { ...p, rope: 2 * t + 0.25, turn: 24 + 5 * up };
}
function cheering(t) {
  const hop = Math.max(0, Math.sin(TAU * 2 * t)) * 7 * (t < 0.5 ? 1 : 0); const hip = [0, -60 - hop]; const chest = [0, hip[1] - 33]; const wave = Math.sin(TAU * 2 * t) * 2.5;
  return front(hip, chest, { stand: 11 + hop * 0.5, air: -hop, turn: 12 + 4 * hop, hand: (s) => [s * (23 + wave), chest[1] - 27 - hop * 0.6] });
}

// Someone in a hammock: the same joints, lying.
const RESTING = {
  lying: true, hip: [6, -25], neck: [-23, -36], head: [-35, -41], lean: -70,
  N: { k: [23, -45], a: [42, -38], toe: [46, -45], e: [-38, -27], w: [-46, -40] },
  F: { k: [18, -40], a: [38, -34], toe: [43, -41], e: [-8, -27], w: [4, -30] },
};

// seconds: one round of the movement; speed: how fast the ground goes by (units a second); rest: the moment of the round
// that looks best standing still; size: a little larger or smaller, so that every sport fills the card alike.
export const SPORTS = {
  squat: { pose: GYM.squat, seconds: 3.4, rest: 0.44, size: 0.95 },
  press: { pose: GYM.press, seconds: 3.4, rest: 0, size: 0.95 },
  hinge: { pose: GYM.hinge, seconds: 3.4, rest: 0.44, size: 0.95 },
  bench: { pose: GYM.bench, seconds: 3.4, rest: 0, size: 0.95 },
  pull: { pose: GYM.pull, seconds: 3.4, rest: 0, size: 0.95 },
  run: { pose: (t) => stepping(t, RUN, { lean: 9, nod: 1.2, arm: [2, 38], elbow: [92, 14] }), seconds: 0.74, speed: 105, rest: 0.2 },
  ride: { pose: riding, seconds: 0.86, speed: 130, rest: 0.12 },
  hike: { pose: (t) => ({ ...stepping(t, WALK, { lean: 12, arm: [14, 20], elbow: [58, 12], poles: 62 }), pack: true }), seconds: 1.2, speed: 42, rest: 0 },
  walk: { pose: (t) => stepping(t, WALK, { lean: 4, arm: [4, 24], elbow: [24, 12] }), seconds: 1.1, speed: 48, rest: 0 },
  swim: { pose: swimming, seconds: 1.9, speed: 34, rest: 0.8, water: true, size: 1.29 },
  row: { pose: rowing, seconds: 2.6, speed: -44, rest: 0.16, water: true, size: 1.19 },
  ski: { pose: skiing, seconds: 1.35, speed: 88, rest: 0 },
  stretch: { pose: stretching, seconds: 7.5, rest: 0.5, mat: true },
  other: { pose: skipping, seconds: 0.92, rest: 0.13 },
  done: { pose: cheering, seconds: 2.4, rest: 0.6 },
  rest: { pose: () => RESTING, seconds: 2.4, rest: 0 },
};
