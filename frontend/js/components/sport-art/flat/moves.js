// The movements of the flat landscape by name (words.js finds the name), each with its place (places.js). Many are the same
// as in the ink landscape; what is drawn better in flat colours is written here, in lifts.js, turning.js and climb.js.
// stride = how far the landscape goes by in one round, slope = how steep the ground is, place, shade = half the width of the
// shadow (0: none), raise = how much the person floats.
import { TAU, disk, ease, faint, from, frac, mid, mix, rad, straight } from '../drawing.js';
import { BALL_SPORTS, inBothHands, shooting, throwing } from '../ball-sports.js';
import { CRANK, OUT, ball, flown, lazily, momentOf, palm, pole, trip, withPoles } from '../gear.js';
import { gliding, nordicSki, stick } from '../mountain.js';
import { FORE, G, SHIN, THIGH, TORSO, UPPER, bend, dressed, eased, flowing, headOn } from '../score.js';
import { RUN, box, hiking, opening, riding, rowing, runningWith, skate, stepping, stretching, walk } from '../sports.js';
import { climb } from './climb.js';
import { FLAT_LIFTS, mat, reaching, standing } from './lifts.js';
import { WHITE } from './palette.js';
import { TURNING, spray } from './turning.js';

// ---- on foot

const run = eased((t) => stepping(t, RUN, { lean: 12, nod: 1.4, arm: [-4, 42], elbow: [88, 16] }), 0.024);
const hike = dressed(withPoles(hiking, 66, 9), (J) => ({ pack: true, behind: (c) => faint(c, 0.5, () => pole(c, J.F)), before: (c) => pole(c, J.N) }));
// Rugby: the egg lies in the arm, held against the ribs.
const rugby = dressed(runningWith, (J, t) => {
  const b = Math.sin(TAU * 2 * t); const e = from(J.neck, -4 + 3 * b, UPPER); Object.assign(J.N, { s2: J.neck, e, w: from(e, 112 + 3 * b, FORE) }); const [x, y] = mid(J.N.e, J.N.w, 0.72);
  return { before(c, { p }) { c.fillStyle = p.pop; c.beginPath(); c.ellipse(x + 1, y - 5.6, 8, 4.9, -0.38, 0, TAU); c.fill(); } };
});
function cheer(t) { // small jumps, both arms up, one knee after the other
  const beat = Math.cos(TAU * 2 * t); const h = (0.5 - 0.5 * beat) ** 1.3; const up = 11 * h; const hip = [0, -61 - up + 5 * (0.5 + 0.5 * beat) ** 3]; const lean = 3 - 7 * h; const neck = from(hip, 180 - lean, TORSO); const wave = Math.sin(TAU * 2 * t - 0.7);
  const leg = (x, side) => { const lift = h * 15 * Math.max(0, side * Math.sin(TAU * t)); return { ...standing(hip, [x - lift * 0.7, G - up - lift]), p: 6 * h + lift * 2.4 }; };
  const arm = (at) => { const e = from(neck, at + 8 * wave, UPPER); return { e, w: from(e, at + 14 + 16 * wave, FORE) }; };
  return { hip, neck, head: headOn(neck, lean - 4 * h), lean, face: -10 * h, sway: -wave, N: { ...leg(3, 1), ...arm(148) }, F: { ...leg(-4, -1), ...arm(196) } };
}

// ---- on wheels and in the snow

function bike(c, { p, rounds }, J) { // no spokes to speak of, no chain
  const back = [-33, -21]; const front = [34, -21]; const top = [21.5, -56]; const seat = [-14.5, -54]; const pen = (colour, width, ...points) => { c.strokeStyle = colour; c.lineWidth = width; straight(c, ...points); };
  for (const [x, y] of [back, front]) {
    c.strokeStyle = p.gear; c.lineWidth = 2.6; c.beginPath(); c.arc(x, y, 19.6, 0, TAU); c.stroke(); c.lineWidth = 0.9;
    faint(c, 0.4, () => { for (let i = 0; i < 3; i += 1) { const a = rounds * TAU * 0.8 + (i * Math.PI) / 3; straight(c, [x - Math.cos(a) * 19, y - Math.sin(a) * 19], [x + Math.cos(a) * 19, y + Math.sin(a) * 19]); } });
  }
  pen(p.pop, 2, CRANK, back, seat); pen(p.pop, 3.4, CRANK, mid(top, front, 0.14), seat, CRANK); pen(p.pop, 2.8, top, front); pen(p.gear, 2.2, seat, [-17, -62]);
  pen(p.gear, 3.2, [-24, -63], [-10.5, -62.4]); pen(p.gear, 2.3, top, [22, -61], [28.5, -61.5]); c.beginPath(); c.arc(28.5, -56.4, 5.1, -Math.PI / 2, Math.PI / 2); c.stroke();
  c.lineWidth = 1.5; c.beginPath(); c.arc(...CRANK, 5.6, 0, TAU); c.stroke(); for (const l of [J.F, J.N]) pen(p.gear, 2.2, CRANK, l.pedal);
}
const ride = (t) => { const J = riding(t); return { ...J, helmet: true, face: 14, sway: 0.2 * Math.sin(TAU * t), between: (c, s) => bike(c, s, J) }; };
const ski = dressed(gliding, (J) => ({ hat: true, behind(c, { p }) { c.strokeStyle = p.popFar; nordicSki(c, J.F); c.strokeStyle = p.gearSoft; stick(c, J.F); c.strokeStyle = p.pop; nordicSki(c, J.N); }, before: (c) => stick(c, J.N) }));
const onIce = (t) => ({ ...skate(t), hat: true });

// Downhill: deep into the knees in every turn, up between two turns, and one pole after the other taps the snow.
function downhill(t) {
  const d = 0.5 - 0.5 * Math.cos(TAU * 2 * t); const hip = [-9 - 7 * d, -50 + 12 * d]; const lean = 27 + 15 * d; const neck = from(hip, 180 - lean, TORSO);
  const arm = (u, back) => {
    const tap = 1 - ease(Math.abs(frac(u + 0.5) - 0.5) / 0.17); const s2 = [neck[0] - 1 + back, neck[1] + 2]; const e = from(s2, 24 + 16 * tap, UPPER); const w = from(e, 80 + 4 * tap, FORE);
    const [x, y] = from(w, -58 + 64 * tap, 36); return { s2, e, w, tip: [x, Math.min(0.6, y)] };
  };
  const N = { ...standing(hip, [1, G - 1]), ...arm(t, 0) }; const F = { ...standing(hip, [8, G - 3.4]), ...arm(t + 0.5, 4) };
  const poleOf = (c, colour, { w, tip }) => { c.strokeStyle = colour; c.lineWidth = 1.8; straight(c, w, tip); const [x, y] = mid(tip, w, 0.12); c.lineWidth = 1.6; straight(c, [x - 2.6, y - 0.6], [x + 2.6, y + 0.6]); };
  const skiOf = (c, colour, x, y) => { c.fillStyle = colour; c.beginPath(); c.moveTo(x - 32, y - 1.6); c.lineTo(x + 34, y - 1.6); c.quadraticCurveTo(x + 42, y - 2, x + 47, y - 7.4); c.quadraticCurveTo(x + 45, y + 1.4, x + 34, y + 1.4); c.lineTo(x - 32, y + 1.4); c.closePath(); c.fill(); };
  return {
    hip, neck, head: headOn(neck, lean * 0.45), lean, face: 2, hat: true, N, F,
    behind(c, { p }) { poleOf(c, p.gearSoft, F); skiOf(c, p.popFar, 9, -2.6); }, before(c, s) { skiOf(c, s.p.pop, 2, 0); spray(c, s, t, -28, d, 14); poleOf(c, s.p.gear, N); },
  };
}

// ---- on the water

// The surface in front of whoever is in the water: `y` where it lies, `share` how much it hides.
function surface(c, { p, W, H, x, ground, time, k }, y, share) {
  const at = (q) => y + Math.sin(q / 17 + time * 2.4) * 1.4 + Math.sin(q / 7 - time * 1.6) * 0.5; const [left, right, low] = [-x / k - 8, (W - x) / k + 8, (H - ground) / k + 20];
  c.beginPath(); c.moveTo(left, low); for (let q = left; q <= right; q += 8) c.lineTo(q, at(q)); c.lineTo(right, low); c.closePath();
  const deep = c.createLinearGradient(0, 0, 0, low); deep.addColorStop(0, p.water); deep.addColorStop(1, mix(p.water, p.paper, 0.55)); c.fillStyle = deep; faint(c, share, () => c.fill());
  c.strokeStyle = mix(WHITE, p.water, 0.55); c.lineWidth = 1.4; c.beginPath(); for (let q = left; q <= right; q += 8) c.lineTo(q, at(q)); faint(c, share < 1 ? 0.9 : 0, () => c.stroke());
}
// Crawl: the hand enters far ahead, presses back under the water to the hip, and comes forward over it with a high elbow.
const circling = (points) => { const f = flowing(points.map(([at, v]) => [at, v + 3.6 * at]), 0.022); return (t) => f(t) - 360 * frac(t); };
const stroke = lazily(() => {
  const upper = circling([[0, 95], [12, 92], [28, 70], [42, 14], [54, -52], [63, -92], [73, -136], [83, -186], [92, -232]]); const fore = flowing([[0, 84], [12, 86], [28, 22], [42, -10], [54, -62], [63, -84], [73, -34], [83, 22], [92, 62]], 0.022);
  return (t) => [upper(t), fore(t)];
});
function swim(t) {
  const roll = Math.sin(TAU * t); const hip = [-14, 1.4]; const neck = [20, -1.4]; const wet = ([x, y]) => [x, y > 0 ? y * 0.72 : y]; // shortened under the water
  const arm = (u, y) => { const s2 = [neck[0] - 1, neck[1] + y]; const [upper, fore] = stroke(u); const e = from(s2, upper, UPPER); return { s2, e: wet(e), w: wet(from(e, fore, FORE)) }; };
  const beat = Math.sin(TAU * 3 * t); const leg = (s) => { const k = from(hip, 8 * s - 88, THIGH); return { k, a: from(k, 13 * s - 90, SHIN), p: 184 }; };
  return {
    hip, neck, head: [34, -4.6 - 0.8 * roll], lean: 86, face: 46, swim: true, cap: true, N: { ...leg(beat), ...arm(t, 1.4 * roll) }, F: { ...leg(-beat), ...arm(t + 0.5, -1 - 1.4 * roll) },
    before(c, s) {
      surface(c, s, 0.4, 0.58); c.fillStyle = mix(WHITE, s.p.water, 0.8);
      for (const u of [frac(t + 0.985), frac(t + 0.485)]) if (u < 0.28) for (let i = 0; i < 6; i += 1) { // where a hand goes in
        const a = 0.34 * i - 2.4; const d = 5 + u * 46 * (0.6 + (i % 3) * 0.25); faint(c, 1 - u / 0.28, () => disk(c, [54 + Math.cos(a) * d * 0.7, Math.sin(a) * d + u * u * 150], Math.max(0.2, 1.6 - u * 3)));
      }
    },
  };
}

// Rowing: the oar is one straight bar over its lock; the hands push it down to lift the blade out and let it up to dip it in.
// At the catch the back leans as far as the arms need.
const LOCK = [10, -16]; const OUTER = 1.3; const DRIVE = 0.42; // the part of the round that pulls
const sitting = eased((t) => {
  const { chain, ...J } = rowing(t); const { w } = J.N; const neckAt = (lean) => from(J.hip, 180 - lean, TORSO); const short = (lean) => Math.hypot(w[0] - neckAt(lean)[0], w[1] - neckAt(lean)[1]) > UPPER + FORE - 1.5;
  let [lean, most] = [J.lean, J.lean + 40]; if (short(lean)) for (let i = 0; i < 18; i += 1) { const m = (lean + most) / 2; if (short(m)) lean = m; else most = m; }
  const neck = neckAt(lean); return { ...J, lean, neck, head: headOn(neck, lean * 0.6), bow: 2.4 };
}, 0.02);
const inWater = (t) => { const u = frac(t); return ease((u + 0.045) / 0.09) * (1 - ease((u - DRIVE + 0.06) / 0.1)) + (u > 0.955 ? ease((u - 0.955) / 0.09) : 0); };
function row(t) {
  const J = sitting(t); const dip = inWater(t); const x = J.N.w[0]; const out = (LOCK[0] - x) * OUTER;
  const tip = [LOCK[0] + out, -8 + 11.5 * dip + (Math.sqrt(62 ** 2 - Math.min(60, Math.abs(out)) ** 2) - 42) * 0.24]; const w = [x, LOCK[1] + (LOCK[1] - tip[1]) / OUTER]; Object.assign(J.N, reaching(J.neck, w)); Object.assign(J.F, reaching(J.neck, w));
  const oar = (c, [dx, dy]) => {
    const end = [tip[0] + dx, tip[1] + dy]; const a = Math.atan2(end[1] - w[1], end[0] - w[0]); straight(c, [w[0] - Math.cos(a) * 3, w[1] - Math.sin(a) * 3], end); c.fillStyle = c.strokeStyle; c.beginPath(); c.ellipse(end[0] + Math.cos(a) * 5, end[1] + Math.sin(a) * 5, 9, 1.5 + 2 * dip, a, 0, TAU); c.fill();
  };
  return {
    ...J, between(c, { p }) { c.fillStyle = p.gearSoft; c.beginPath(); c.roundRect(J.hip[0] - 9, -4.4, 15, 3, 1.5); c.fill(); c.strokeStyle = p.gearSoft; c.lineWidth = 2.2; oar(c, [7, -8]); },
    before(c, s) {
      const { p } = s; c.fillStyle = p.pop; c.beginPath(); c.moveTo(-86, -3.4); c.quadraticCurveTo(-20, -6.4, 60, -5.6); c.lineTo(104, -3.8); c.quadraticCurveTo(60, 4.6, 0, 4.6); c.quadraticCurveTo(-56, 4.4, -86, -3.4); c.fill();
      c.fillStyle = p.popFar; c.beginPath(); c.moveTo(-70, 1); c.quadraticCurveTo(0, 6, 80, 0); c.quadraticCurveTo(50, 4.8, 0, 4.8); c.quadraticCurveTo(-46, 4.6, -70, 1); c.fill();
      c.strokeStyle = p.gear; c.lineWidth = 1.8; straight(c, [4, -5], [10, -17]); c.lineWidth = 2.6; oar(c, [0, 0]); surface(c, s, 3.4, 1);
      c.strokeStyle = mix(WHITE, p.water, 0.6); c.lineWidth = 1.5; for (const [a, b, y] of [[-70, -44, 7], [-30, 14, 10], [30, 58, 6.6], [-96, -80, 12]]) { const m = Math.sin(s.time * 1.7 + a) * 5; straight(c, [a + m, y], [b + m, y]); }
    },
  };
}

// Kayak: the paddle is held in space, one blade on our side, the other behind the boat. The end on our side goes round: in
// beside the feet, back through the water to the hip, out and forward.
const SHAFT = 41;
function paddle(t) {
  const a = TAU * t; const [dx, dy] = [0.62 * Math.cos(a), 0.56 * Math.sin(a + 0.12)]; const dz = Math.sqrt(1 - dx * dx - dy * dy); const hip = [-14, -9]; const lean = 9; const neck = from(hip, 180 - lean, TORSO);
  const at = (r) => [neck[0] + 21 + (dx + 0.1 * dz) * r, neck[1] + 12.5 + (dy + 0.3 * dz) * r]; // a place on the paddle
  const limb = (s) => { const s2 = [neck[0] + s * 3.4 * Math.cos(a), neck[1] + 1.4 + s * 1.2]; return { k: [13, -14], a: [38, -4], s2, ...reaching(s2, at(s * 15)) }; };
  const shaft = (c, p, r0, r1) => { c.strokeStyle = p.gear; c.lineWidth = 2.3; straight(c, at(r0), at(r1)); };
  const blade = (c, p, s, level) => { // only what is above the water, and a ring where it goes in
    const end = at(s * (SHAFT + 8)); const root = at(s * SHAFT); const turn = Math.atan2(end[1] - root[1], end[0] - root[0]); const long = Math.max(5.2, Math.hypot(end[0] - root[0], end[1] - root[1]) * 1.15);
    c.save(); c.beginPath(); c.rect(-200, -300, 400, 300 + level); c.clip(); c.fillStyle = p.gear; c.beginPath(); c.ellipse(...end, long, 4, turn, 0, TAU); c.fill(); c.restore();
    c.fillStyle = mix(WHITE, p.water, 0.75); faint(c, 0.9 * ease((end[1] + 3 - level) / 5), () => { c.beginPath(); c.ellipse(end[0], level + 0.4, 10, 1.3, 0, 0, TAU); c.fill(); });
  };
  const hull = (c, p) => {
    c.fillStyle = p.pop; c.beginPath(); c.moveTo(-80, -8); c.quadraticCurveTo(-46, -11.5, -30, -11); c.quadraticCurveTo(-9, -8.6, 14, -11.6); c.quadraticCurveTo(52, -12, 94, -9.4); c.quadraticCurveTo(52, 5, 4, 5); c.quadraticCurveTo(-48, 5, -80, -8); c.fill();
    c.fillStyle = p.popFar; c.beginPath(); c.moveTo(-62, -1.6); c.quadraticCurveTo(4, 3.4, 74, -2.4); c.quadraticCurveTo(46, 5, 4, 5); c.quadraticCurveTo(-40, 5, -62, -1.6); c.fill();
  };
  return {
    hip, neck, head: headOn(neck, 5), lean, sway: 0.3 * Math.sin(a), N: limb(1), F: limb(-1),
    behind(c, { p }) { blade(c, p, -1, -5); shaft(c, p, -SHAFT, -2); }, before(c, { p }) { hull(c, p); shaft(c, p, -14, SHAFT); blade(c, p, 1, 8.5); },
  };
}

// ---- classes, with a ball

const boxing = dressed(box, (J) => ({ before(c, { p }) { // the gloves
  for (const [l, colour] of [[J.F, p.popFar], [J.N, p.pop]]) { c.save(); c.translate(...palm(l, 3.4)); c.rotate(Math.atan2(l.w[1] - l.e[1], l.w[0] - l.e[0])); c.fillStyle = colour; c.beginPath(); c.ellipse(0, 0, 6, 4.9, 0, 0, TAU); c.fill(); c.restore(); }
} }));
function stretch(t) { // on one knee, the hips sink forward, the arms rise
  const { N, F, ...J } = stretching(t); const b = 0.5 - 0.5 * Math.cos(TAU * t); const hip = [-2 + 7 * b, -26 + 3 * b]; const go = ([x, y]) => [x + hip[0] - J.hip[0], y + hip[1] - J.hip[1]];
  return { ...J, hip, neck: go(J.neck), head: go(J.head), swapLegs: false, N: { k: [-17, G], a: [-44, -4.8], p: 92, e: go(N.e), w: go(N.w) }, F: { ...standing(hip, [27, G]), e: go(F.e), w: go(F.w) }, behind: mat(-60, 116) };
}
// From the front: a trunk, two legs and two arms that reach their hands.
function facing({ hip, chest, head = [chest[0], chest[1] - 18.5], wide = 1, feet, grips, ...more }) {
  const [L, R] = [-1, 1].map((d, i) => {
    const h = [hip[0] + d * 5.4, hip[1]]; const s = [chest[0] + d * 12 * wide, chest[1] + 1]; return { h, a: feet[i], k: bend(h, feet[i], THIGH - 1, SHIN - 1, -d), s, ...reaching(s, grips[i], d, 0.6) };
  });
  return { front: true, hip, chest, head, wide, L, R, ...more };
}
// Skipping: the rope goes over the head, comes down before the person and passes under both feet.
const skip = eased((t) => {
  const a = TAU * 2 * t; const v = 9 * (0.5 - 0.5 * Math.cos(a)) - 1.6; const lift = (v + Math.sqrt(v * v + 1.6)) / 2 - 0.2; const dip = Math.max(0, lift - v - 0.2); const hip = [0, -61.4 - lift + dip * 2]; const chest = [0, hip[1] - 33.4];
  const turn = a + 0.12; const [l, r] = [-1, 1].map((d) => [d * (25 + 1.6 * Math.sin(turn)), chest[1] + 27 + 2.4 * Math.cos(turn)]);
  // Long enough to clear the head by a good hand; what is left over below lies wider on the floor.
  const free = l[1] - Math.cos(turn) * 88; const over = Math.max(0, free - 1.4); const bow = 17 + 9 * Math.abs(Math.cos(turn)) + over * 0.55; const pull = l[1] + (free - over - l[1]) * 1.333;
  const rope = (c, { p }) => { c.strokeStyle = p.pop; c.lineWidth = 2.2; c.beginPath(); c.moveTo(...l); c.bezierCurveTo(l[0] - bow, pull, r[0] + bow, pull, ...r); c.stroke(); };
  return facing({ hip, chest, feet: [[-6, G - lift], [6, G - lift]], grips: [l, r], [Math.sin(turn) > 0 ? 'before' : 'behind']: rope });
}, 0.02, /^(hip|chest|head)$|\.[hkase]$/);

// Golf from the front: look at the ball, turn away slowly, a short rest, swing through, stand and look after it.
const TEE = 57.4; // the moment the club meets the ball
const swinging = lazily(() => {
  const turn = flowing([[0, 0], [12, 0], [38, -128], [45, -132], [55, 0], [63, 118], [70, 138], [80, 136], [96, 4]], 0.018); const club = flowing([[0, 0], [12, 0], [38, -222], [46, -232], [52, -96], [55.4, 0], [60, 92], [68, 232], [80, 236], [96, 6]], 0.012);
  const shift = flowing([[0, 0], [12, 0], [38, -2.6], [46, -1], [56, 4], [70, 6.4], [80, 6.2], [96, 0]], 0.018); return (t) => [turn(t), club(t), shift(t)];
});
function golfing(t) {
  const [turn, club, shift] = swinging(t); const u = Math.min(1, Math.abs(turn) / 130); const through = ease(turn / 130); const hip = [shift, -59.6 - 0.8 * through]; const chest = [shift * 0.75, hip[1] - 32 - 1.4 * through];
  const w = from([chest[0], chest[1] + 2], turn, 32 - 3 * u); const tip = from(w, club, 50); const a = rad(club);
  const stickOf = (c, { p }) => { c.strokeStyle = p.gear; c.lineWidth = 2; straight(c, w, tip); c.lineWidth = 4; straight(c, tip, [tip[0] + Math.cos(a) * 4.6, tip[1] - Math.sin(a) * 4.6]); };
  return facing({ hip, chest, tip, wide: 1 - 0.45 * u, feet: [[-10.5 + 2 * through, G - 5 * through], [10.5, G]], grips: [w, w], head: [chest[0] + 0.5 * through, chest[1] - 17 - 1.5 * through], [Math.abs(club) > 150 ? 'behind' : 'before']: stickOf });
}
const golfer = eased(golfing, 0.014, /^[LR]\.[ke]$/);
const driven = lazily(() => { const x = golfing(0.02).tip[0] + 7.5; return trip([[TEE - 1.6, x, -2.4], [TEE + 6, OUT, -72, 3], [TEE + 30, OUT, -96], [TEE + 30.01, x, -2.4], [TEE + 98, x, -2.4]]); });
function golf(t) {
  const J = golfer(t); const since = frac(t - (TEE + 30) / 100); const r = since > 0.68 ? 2.6 : 2.6 * ease(since * 20); // the next ball grows on the tee
  return { ...J, before(c, s) { J.before?.(c, s); ball(c, s, driven(t), r); } };
}

// Football: the leg swings back bent, stretches through the ball and swings on; the arms keep the balance.
const pass = lazily(() => {
  const thigh = flowing([[0, 4], [18, 4], [36, -30], [42, -31], [51, 20], [58, 50], [64, 54], [84, 6]], 0.02); const knee = flowing([[0, 8], [18, 10], [36, 62], [42, 74], [51, 14], [58, 6], [64, 10], [84, 12]], 0.02);
  const lean = flowing([[0, 5], [18, 6], [40, 10], [52, 2], [62, -9], [84, 4]], 0.02); return (t) => [thigh(t), knee(t), lean(t)];
});
function kicking(t) {
  const [thigh, knee, lean] = pass(t); const hip = [-3 + 2 * ease((thigh + 31) / 80), -61 + 0.8 * Math.cos(TAU * t)]; const neck = from(hip, 180 - lean, TORSO); const k = from(hip, thigh, THIGH); const [x, y] = from(k, thigh - knee, SHIN); const swing = thigh / 54;
  const arm = (up, fold) => { const e = from(neck, up, UPPER); return { e, w: from(e, up + fold, FORE) }; };
  return {
    hip, neck, head: headOn(neck, lean + 3), lean, face: 8 + 4 * Math.cos(TAU * t), F: { ...standing(hip, [1, G]), ...arm(6 + 52 * swing, 26) },
    N: { k, a: [x, Math.min(G, y)], p: Math.max(-30, Math.min(58, (knee - thigh) * 0.8)) * ease(Math.abs(thigh - 5) / 14), ...arm(4 - 44 * swing, 18) },
  };
}
const kicked = lazily(() => { // into the goal, down, and the next one rolls in
  const x = 24; const hit = momentOf(kicking, 0.44, 0.6, (J) => J.N.a[0] + 6 > x - 5);
  return trip([[hit, x, -5.4], [hit + 14, 118, -40, 9], [hit + 27, 110, -5.4, 8], [hit + 40, OUT, -5.4], [hit + 41, OUT, -5.4], [hit + 80, x, -5.4, 0, 2.2], [hit + 100, x, -5.4]]);
});
const football = (t) => ({ ...kicking(t), before: (c, s) => ball(c, s, kicked(t), 5.2) });
// Into the hoop and into the goal of their places.
const shot = lazily(() => flown(4.4, [[53, ...inBothHands(shooting(0.53))], [74, 93, -114], [79, 93, -90], [90, 91, -6.4], [104, ...inBothHands(shooting(0.04))]]));
const basketball = dressed(shooting, (J, t) => ({ before: (c, s) => ball(c, s, t > 0.04 && t < 0.53 ? inBothHands(J) : shot(t), 6.2) }));
const thrown = lazily(() => flown(4.2, [[58, ...palm(throwing(0.58).N, 4.4)], [70, 122, -40], [82, OUT, -20], [87, OUT, -62], [104, ...palm(throwing(0.04).N, 4.4)]]));
const handball = dressed(throwing, (J, t) => ({ before: (c, s) => ball(c, s, t > 0.04 && t < 0.58 ? palm(J.N, 4.4) : thrown(t), 4.4) }));

const BALLS = { football: [football, 'footballPitch'], basketball: [basketball], handball: [handball], volleyball: [null, 'beach'], tennis: [], badminton: [], tableTennis: [], floorball: [], rugby: [rugby, 'rugbyPitch'], golf: [golf] };
const ballSports = Object.fromEntries(Object.entries(BALLS).map(([name, [pose, place = name]]) => [name, { ...BALL_SPORTS[name], ...(pose && { pose }), place }]));
Object.assign(ballSports.rugby, { seconds: 1.4, stride: 88 }); Object.assign(ballSports.golf, { seconds: 7.3, rest: 0.75 }); Object.assign(ballSports.football, { seconds: 4.5, rest: 0.52 }); ballSports.tableTennis.seconds = 3.8;

const HANGING = { seconds: 4.8, rest: 0.25, hammock: true };
export const FLAT = {
  run: { pose: run, place: 'promenade', seconds: 1.3, rest: 0.2, stride: 78 },
  walk: { pose: walk, place: 'walk', seconds: 1.9, rest: 0, stride: 52 },
  hike: { pose: hike, place: 'trail', seconds: 2.2, rest: 0, stride: 51, slope: 7 },
  ride: { pose: ride, place: 'road', seconds: 1.7, rest: 0.12, stride: 112, shade: 52 },
  ski: { pose: ski, place: 'track', seconds: 3.2, rest: 0, stride: 150, snowing: true },
  downhill: { pose: downhill, place: 'slope', seconds: 5.5, rest: 0.25, stride: 343, slope: -8 },
  skate: { pose: onIce, place: 'rink', seconds: 5.3, rest: 0.22, stride: 264 },
  inline: { pose: skate, place: 'promenade', seconds: 5.3, rest: 0.22, stride: 264 },
  swim: { pose: swim, place: 'pool', seconds: 4, rest: 0.8, stride: 64, size: 1.22, raise: 13, shade: 0 },
  row: { pose: row, place: 'lake', seconds: 4.5, rest: 0.16, stride: -103, size: 1.12, shade: 0 },
  paddle: { pose: paddle, place: 'river', seconds: 3.8, rest: 0.2, stride: 72, shade: 0 },
  climb, ...TURNING,
  box: { pose: boxing, place: 'ring', seconds: 4.8, rest: 0.58 },
  stretch: { pose: stretch, place: 'stretch', seconds: 12, rest: 0.5 },
  skip: { pose: skip, place: 'sportsHall', seconds: 1.9, rest: 0.13 },
  ...ballSports, ...FLAT_LIFTS,
  unknown: { pose: opening, place: 'meadow', seconds: 7.8, rest: 0.6, size: 0.94 },
  empty: { place: 'meadow', seconds: 4, rest: 0 }, // only the place, nobody in it
  done: { pose: cheer, place: 'finish', seconds: 2.4, rest: 0.25, size: 0.84 },
  rest: { ...HANGING, place: 'garden' },
};
