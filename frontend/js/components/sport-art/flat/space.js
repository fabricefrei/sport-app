// A person in space for the flat landscape: every joint has a place to the side (x), down (y) and towards us (z), so that the
// whole figure can really turn round. For movements that need it (turning.js, climb.js).
import { TAU, clamp, ease, mid, mix, rad } from '../drawing.js';
import { FORE, SHIN, THIGH, UPPER } from '../score.js';
import { downTheSide, sizeOf, tube } from './figure.js';

export const add = (a, b, k = 1) => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const turned = ([x, y, z], angle, axis = 0) => { const s = Math.sin(angle); const k = Math.cos(angle); return [axis + (x - axis) * k + z * s, y, -(x - axis) * s + z * k]; };
// The knee between hip and ankle, on the side where `pole` points. Almost straight, it closes gently instead of snapping.
function joint(a, b, one, two, pole) {
  const way = add(b, a, -1); const n = Math.max(0.01, Math.hypot(...way)); const u = way.map((v) => v / n); const most = one + two; const soft = 3;
  const far = n > most - soft ? most - soft * Math.exp((most - soft - n) / soft) - 0.02 : n; const x = (one * one - two * two + far * far) / (2 * far); const h = Math.sqrt(Math.max(0, one * one - x * x));
  const q = add(pole, u, -dot(pole, u)); const m = Math.hypot(...q) || 1; return add(add(a, u, x * (n / far)), q, h / m);
}
// a: 0 down, 90 out to the side, 180 up; f: forward.
const towards = (side, a, f) => [side * Math.sin(rad(a)) * Math.cos(rad(f)), Math.cos(rad(a)) * Math.cos(rad(f)), Math.sin(rad(f))];

// o: hip [x, y, z], roll (to the side), pitch (forward), yaw (the turn), twist (of the chest against the hips), axis (what it
// turns about), look or gaze (where the head turns: with the body, or on its own), nod; legs and arms as [left, right] as we
// see them. A leg: ankle a, out (where the toes point), toe (how far they point down), pole (where the knee goes) or a fixed
// knee k; stand = the feet stay where they are while the hips turn. An arm: [a, f, a, f] for the upper arm and the forearm, or
// grips(at) = both hands around a point `hands` of the body. high = how much from above we look; what it wears and holds stays.
export function inSpace(o) {
  const { hip, roll = 0, pitch = 0, yaw = 0, twist = 0, axis = 0, look = 0, nod = 0, legs, arms, high = 0 } = o; const angle = rad(yaw); const turn = (q) => turned(q, angle, axis);
  const onBody = (q) => { // a place on the upper body, seen from the hip
    const [x, y, z] = turned(q, rad(twist)); const [p, r] = [rad(pitch), rad(roll)]; const y1 = y * Math.cos(p) + z * Math.sin(p); const z1 = -y * Math.sin(p) + z * Math.cos(p);
    return add(hip, [x * Math.cos(r) - y1 * Math.sin(r), x * Math.sin(r) + y1 * Math.cos(r), z1]);
  };
  const L = [-1, 1].map((d, i) => {
    const { a, out = 40, toe = 0, pole = [d * 0.7, 0, 1], k } = legs[i]; const h = add(hip, [d * 5.4, 0, 0]);
    const knee = k ?? joint(o.stand ? turn(h) : h, a, THIGH - 0.6, SHIN - 0.6, pole); const toes = [d * Math.sin(rad(out)) * Math.cos(rad(toe)), Math.sin(rad(toe)), Math.cos(rad(out)) * Math.cos(rad(toe))];
    return o.stand ? { h: turn(h), k: knee, a, toes } : { h: turn(h), k: turn(knee), a: turn(a), toes: turned(toes, angle) };
  });
  const held = o.grips?.(turn(onBody(o.hands ?? [0, 0, 0])));
  const A = [-1, 1].map((d, i) => {
    const s = onBody([d * 11.4, -32.2, 0]);
    if (held) { const S = turn(s); return { s: S, e: joint(S, held[i], UPPER, FORE, turned(o.elbow?.(d) ?? [d * 0.8, 1, -0.3], angle + rad(twist))), w: held[i] }; }
    const [a, f, b, g] = arms[i]; const lean = d * roll * (o.follow ?? 0.6); const e = add(s, towards(d, a - lean, f), UPPER - 1); return { s: turn(s), e: turn(e), w: turn(add(e, towards(d, b - lean, g), FORE - 1)) };
  });
  const flat = (q) => [q[0], q[1] + high * q[2]];
  const space = { ...o, L, A, flat, yaw, twist, roll, nod, look: o.gaze ?? yaw + look, hip: turn(hip), waist: turn(onBody([0, -13, 0])), chest: turn(onBody([0, -33.4, 0])), head: turn(onBody([Math.sin(rad(roll)) * 1.5, -51.6, 1.5])) };
  return { space, hip: flat(space.hip), behind: o.behind, before: o.before };
}

// The head as a ball: the face is a round patch that travels round it, the rest is hair.
const FACE = rad(66); const DOWN = rad(26); const N = 48;
function ball(c, at, { look, roll, nod, hat, cap }, k, woman) {
  const R = 8.1; const W = R * 0.95; const H = R * 1.08; const s = Math.sin(rad(look)); const f = Math.cos(rad(look));
  c.save(); c.translate(...at); c.rotate(rad(roll * 0.8 + nod)); c.fillStyle = k.hair;
  if (woman && (hat || cap)) tube(c, [[-R * 0.7 * s, 2 - f], [-R * 1.1 * s - 1, 9], [-R * 1.3 * s - 2, 16]], [[0, 3.4], [1, 3.4], [2, 1]], { r: 0.5 });
  else if (woman) { c.beginPath(); c.arc(-R * 0.62 * s, -R - 0.6 + 1.2 * Math.abs(s), 4, 0, TAU); c.fill(); }
  c.beginPath(); c.ellipse(0, -0.2, W * 1.07, H * 1.05, 0, 0, TAU); c.fill();
  const middle = [s * Math.cos(DOWN), Math.sin(DOWN), f * Math.cos(DOWN)]; const side = [f, 0, -s]; const up = [-s * Math.sin(DOWN), Math.cos(DOWN), -f * Math.sin(DOWN)];
  const rim = Array.from({ length: N }, (_, i) => { const q = (i / N) * TAU; return [0, 1, 2].map((j) => middle[j] * Math.cos(FACE) + (side[j] * Math.cos(q) + up[j] * Math.sin(q)) * Math.sin(FACE)); });
  const first = rim.findIndex((v, i) => v[2] > 0 && rim[(i + N - 1) % N][2] <= 0); // where the rim of the face comes into view
  if (first >= 0) {
    const seen = []; for (let i = 0; i < N && rim[(first + i) % N][2] > 0; i += 1) seen.push(rim[(first + i) % N]);
    const last = seen.at(-1); const a = Math.atan2(last[1], last[0]); const go = (((Math.atan2(seen[0][1], seen[0][0]) - a) % TAU) + TAU) % TAU; // then along the edge of the head
    c.fillStyle = k.skin; c.beginPath(); for (const v of seen) c.lineTo(v[0] * W, v[1] * H); for (let i = 0; i <= 12; i += 1) c.lineTo(Math.cos(a + (go * i) / 12) * W, Math.sin(a + (go * i) / 12) * H); c.closePath(); c.fill();
  }
  c.fillStyle = k.pop;
  if (hat) { c.beginPath(); c.moveTo(-W * 1.14, -1.6); c.bezierCurveTo(-W * 1.14, -H * 1.55, W * 1.14, -H * 1.55, W * 1.14, -1.6); c.quadraticCurveTo(0, 0.6 - 3 * f, -W * 1.14, -1.6); c.fill(); }
  if (cap) {
    c.beginPath(); c.moveTo(-W * 1.12, -2); c.bezierCurveTo(-W * 1.12, -H * 1.5, W * 1.12, -H * 1.5, W * 1.12, -2); c.quadraticCurveTo(0, -4.6 + 1.6 * f, -W * 1.12, -2); c.fill();
    if (f > -0.4) { c.beginPath(); c.ellipse(s * W * 1.05, -2.6 + 1.2 * f, 4 + 3.6 * Math.abs(f), 1.7, 0, 0, TAU); c.fill(); }
  }
  c.restore();
}
function boot(c, a, toes, flat) { // heel and toe in space, a flat sole
  const low = 1.9 * Math.max(0, 1 - Math.abs(toes[1]) * 1.1); const heel = flat(add(a, toes, -2.2)); const toe = flat(add(a, toes, 8)); heel[1] += low; toe[1] += low * 1.35 + Math.max(0, toes[2]) * 1.2;
  tube(c, [flat(a), mid(heel, toe, 0.25)], [[0, 2.9], [1, 2.9]]); tube(c, [heel, mid(heel, toe, 0.5), toe], [[0, 3], [1, 3.1], [2, 2.2]], { r: 0.3 });
}
const TIGHTS = [[0, 6], [0.4, 7], [1, 4.6], [1.3, 4.4], [2, 2.9]]; const SHORTS = [[0, 6.2], [0.45, 7.3], [1, 6.7]];

export function paintInSpace(c, { space: o }, p, { woman }) {
  const { flat } = o; const S = sizeOf(woman); const longLegs = woman || o.hat || o.long; const longArms = o.hat || o.long;
  // As wide as a part looks from the front and from the side, by how far it is turned.
  const turnedBy = (deg) => (front, side) => Math.hypot(front * Math.cos(rad(deg)), side * Math.sin(rad(deg))); const wide = turnedBy(o.yaw + o.twist); const wideHip = turnedBy(o.yaw);
  // Farther limbs a little darker, gently, so that nothing blinks while the figure turns.
  const tone = (z, part) => { const q = ease((-z - 2) / 12); return q <= 0 ? p.near[part] : q >= 1 ? p.far[part] : mix(p.far[part], p.near[part], q); };
  const pointing = (a, b, long) => clamp(1 - Math.hypot(a[0] - b[0], a[1] - b[1]) / long);
  const depth = { leg: (l) => (l.k[2] + l.a[2]) / 2 - o.hip[2], arm: (l) => l.s[2] * 0.4 + l.e[2] * 0.4 + l.w[2] * 0.2 - o.chest[2] };
  const leg = (l) => {
    const bones = [flat(l.h), flat(l.k), flat(l.a)]; const z = depth.leg(l); if (!longLegs) { c.fillStyle = tone(z, 'skin'); tube(c, bones, S.leg, { start: 0.3, more: -0.6 }); }
    c.fillStyle = tone(z, 'shoe'); boot(c, l.a, l.toes, flat); c.fillStyle = tone(z, 'legs');
    tube(c, bones, longLegs ? TIGHTS : SHORTS, { end: longLegs ? 1.9 : 0.62, more: -0.6, cut: 'end', stub: longLegs ? pointing(bones[1], bones[2], SHIN) : pointing(bones[0], bones[1], THIGH) });
  };
  const arm = (l) => {
    const bones = [flat(l.s), flat(l.e), flat(l.w)]; const z = depth.arm(l); if (!o.hat) { c.fillStyle = tone(z, 'skin'); tube(c, bones, S.arm); }
    c.fillStyle = tone(z, 'shirt'); tube(c, bones, S.arm, { end: o.hat ? 1.92 : o.long ? 1.66 : S.sleeve, more: longArms ? 0.6 : 0.9, cut: 'end', stub: longArms ? pointing(bones[1], bones[2], FORE) : pointing(bones[0], bones[1], UPPER) });
  };
  const trunk = () => {
    const [h, m, n] = [flat(o.hip), flat(o.waist), flat(o.chest)]; const way = Math.hypot(n[0] - h[0], n[1] - h[1]); const u = [(n[0] - h[0]) / way, (n[1] - h[1]) / way];
    const off = ([x, y], side, up = 0) => [x - u[1] * side + u[0] * up, y + u[0] * side + u[1] * up];
    c.fillStyle = p.near.legs; const seat = wideHip(S.hips - 6, 1); tube(c, [off(h, -seat), off(h, seat)], [[0, 6], [1, 6]], { r: 0.1 });
    const [left, right] = [-1, 1].map((d) => ({
      hem: off(h, d * wideHip(S.hips + 1.4, 7.4), -0.6), waist: off(m, d * wide(S.waist, 5.6)), pit: off(n, d * wide(S.shoulders - 0.6, 7), -9), shoulder: off(n, d * wide(S.shoulders + 0.4, 6), 2),
      top: off(n, d * wide(S.shoulders - 1.6, 4.6), 3.9), neck: off(n, d * wide(4.4, 3.6), 4.4),
    }));
    c.fillStyle = p.near.skin; tube(c, [n, mid(n, flat(o.head), 0.75)], [[0, 4.1], [1, 3.4]]);
    c.fillStyle = p.near.shirt; c.beginPath(); c.moveTo(...left.neck); c.quadraticCurveTo(...off(n, 0, 3), ...right.neck); c.lineTo(...right.top); c.quadraticCurveTo(...right.shoulder, ...mid(right.shoulder, right.pit, 0.4));
    downTheSide(c, right, left); c.quadraticCurveTo(...left.shoulder, ...left.top); c.lineTo(...left.neck); c.fill();
  };
  // What is farther away first; the legs of someone who stands always before the body.
  const parts = [
    ...o.L.map((l) => [depth.leg(l) - (o.sit ? 0 : 200), () => leg(l)]), ...o.A.map((l) => [depth.arm(l) + 2, () => arm(l)]),
    [0, trunk], [1 + Math.max(0, o.head[2] - o.chest[2]), () => ball(c, flat(o.head), o, p.near, woman)],
  ];
  parts.sort((a, b) => a[0] - b[0]).forEach(([, draw]) => draw());
}
