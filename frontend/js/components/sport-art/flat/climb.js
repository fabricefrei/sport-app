// Climbing in the flat landscape: on a rock face high above the valley, seen half from behind, on a rope from above. One foot
// steps up, the leg pushes the body up, then the opposite hand takes the next hold; the same again on the other side. Hands
// and feet stay on their holds, the rock itself passes by.
import { TAU, clamp, ease, flat, frac, noise, rad } from '../drawing.js';
import { newCanvas } from '../brush.js';
import { inSpace } from './space.js';

const STEP = 38; const HALF = STEP / 2; // one round, and half of it
const YAW = 142; const WALL = 15; const HAND = 20; const FOOT = 15; const REACH = 61; const MIDDLE = -62; // where the hip is in the picture
const ROUNDS = 8; const HIGH = STEP * ROUNDS; // the piece of rock that goes round and round
const COS = Math.cos(rad(YAW)); const SIN = Math.sin(rad(YAW));
const go = (s, a, b) => ease((s - a) / (b - a)); const arc = (s, a, b) => Math.sin(Math.PI * clamp((s - a) / (b - a))) ** 2;

// Heights on the rock, up is positive. s counts the half rounds: even ones start with the near foot, odd ones with the far foot.
const rise = (s) => { const n = Math.floor(s); return HALF * (n + go(s - n, 0.3, 0.72)); };
// A limb that moves in every second half round, by a whole step.
function limb(s, first, a, b) { const v = (s - first) / 2; const n = Math.floor(v); const u = (v - n) * 2; return { up: STEP * (n + go(u, a, b)), off: u < 1 ? arc(u, a, b) : 0 }; }
// The picture follows the body softly: most of every push is seen as the body rising, the rest as the rock going down.
let soft = null;
function seen(t) {
  const N = 200;
  if (!soft) {
    const raw = Array.from({ length: N }, (_, i) => rise((i / N) * 2) - (i / N) * STEP); const near = []; let sum = 0;
    for (let j = -30; j <= 30; j += 1) { const v = Math.exp(-0.5 * (j / 14) ** 2); near.push([j, v]); sum += v; }
    soft = raw.map((_, i) => near.reduce((m, [j, v]) => m + (raw[(i + j + N) % N] * v) / sum, 0));
  }
  const x = frac(t) * N; const i = Math.floor(x) % N; const q = x - Math.floor(x); return t * STEP + 0.55 * (soft[i] * (1 - q) + soft[(i + 1) % N] * q);
}

function climbing(t) {
  const s = t * 2; const view = seen(t); const y = (up) => MIDDLE - (up - view); const n = Math.floor(s); const v = s - n; const near = n % 2 === 0 ? 1 : -1; // whose foot steps
  const high = go(v, 0.02, 0.3) * (1 - go(v, 0.34, 0.72)); const reach = arc(v, 0.62, 1.02); const side = near * (go(v, 0.2, 0.55) * 2 - 1); // the weight goes over to the foot that steps up
  const feet = [limb(s, 0, 0.04, 0.32), limb(s, 1, 0.04, 0.32)]; const hands = [limb(s, 1, 0.62, 0.94), limb(s, 0, 0.62, 0.94)];
  const legs = [-1, 1].map((d, i) => { const { up, off } = feet[i]; return { a: [d * (FOOT + 3 * off), y(up - 50.6 + (i ? HALF : 0)), WALL - 6 - 7 * off], out: 30, toe: -4 + 22 * off, pole: [d * 1.2, -0.25, 0.35] }; });
  const grips = () => [-1, 1].map((d, i) => { const { up, off } = hands[i]; const [a, z] = [d * HAND, WALL - 1.5 - 5 * off]; return [a * COS + z * SIN, y(REACH - (i ? HALF : 0) + up) - 2.5 * off, -a * SIN + z * COS]; });
  const J = inSpace({
    hip: [-side * 5, y(rise(s)) + 1.5 * high, -1.5 - 4.5 * high + 1.5 * reach], roll: -side * 6, pitch: 5 - 5 * high + 3 * reach, twist: near * 7 * reach, yaw: YAW, gaze: 158, nod: -10 - 8 * reach + 16 * high,
    long: true, legs, grips, elbow: (d) => [d * 0.45, 1, -0.45],
  });
  return { ...J, behind(c, scene) { rock(c, scene, view); rope(c, scene, J.hip, t); } };
}

// ---- the rock

const LEFT = -31; const WIDE = 170; const IN = 14; // the edge of the rock lies IN from the left of its piece
const EDGE = [[0, -3], [22, 1], [41, -4.5], [60, -1], [88, -6], [109, 0.5], [131, -2.5], [150, -7], [177, -1.5], [203, 1], [226, -5], [247, -1], [270, -5.5]]; // [y, x]
// Broad faces in the light and in the shade, then a few cracks.
const FACES = [
  [0.13, [-9, 60], [40, 38], [58, 92], [30, 128], [-9, 131]], [0.27, [40, 38], [96, 10], [118, 70], [58, 92]], [0.15, [58, 92], [118, 70], [156, 104], [156, 170], [78, 150]],
  [0.25, [-9, 150], [30, 128], [78, 150], [52, 206], [-9, 203]], [0.14, [-9, 226], [52, 206], [84, 246], [40, 326], [-9, 310]], [0.28, [52, 206], [78, 150], [156, 170], [156, 236], [84, 246]], [0.16, [84, 246], [156, 236], [156, 330], [96, 298]],
];
const CRACKS = [[[62, 20], [55, 48], [63, 72], [57, 96]], [[96, 120], [88, 146], [97, 170]], [[70, 214], [78, 240], [71, 262]], [[122, 30], [116, 52]]];
function piece(p, scale) {
  const el = newCanvas(); el.width = Math.ceil(WIDE * scale); el.height = Math.ceil(HIGH * scale); const c = el.getContext('2d'); c.scale(scale, scale);
  const edge = [-1, 0, 1].flatMap((o) => EDGE.map(([y, x]) => [IN + x, y + o * HIGH])).filter(([, y]) => y > -40 && y < HIGH + 40);
  flat(c, [[WIDE, -40], ...edge, [WIDE, HIGH + 40]]); c.clip(); c.fillStyle = p.land(0.2); c.fillRect(0, 0, WIDE, HIGH);
  Object.assign(c, { lineCap: 'round', lineJoin: 'round', strokeStyle: p.land(0.4), lineWidth: 1.3 });
  for (const o of [-HIGH, 0, HIGH]) {
    for (const [k, ...points] of FACES) { c.fillStyle = p.land(k); flat(c, points.map(([x, y]) => [IN + x, y + o])); c.fill(); }
    for (const l of CRACKS) { c.beginPath(); l.forEach(([x, y]) => c.lineTo(IN + x, y + o)); c.stroke(); }
  }
  return el;
}
function ledge(c, p, x, y, w, q) { // a hold: light on top, with its shadow below
  const l = x - w * (0.8 + 0.5 * q); const r = x + w * (1.3 - 0.5 * q); const h = 3 + 2.6 * q;
  c.fillStyle = p.land(0.66); flat(c, [[l, y + 0.4], [r, y - 0.6], [r - w * 0.3, y + h * 0.7], [x - w * 0.2 * q, y + h]]); c.fill();
  c.strokeStyle = p.land(p.dark ? 0.98 : 0.06); c.lineWidth = 1.5; c.beginPath(); c.moveTo(l, y); c.lineTo(r, y - 1); c.stroke();
}
function rock(c, s, view) {
  const { p } = s; const round = Math.floor(s.rounds); const top = -s.ground - 10; const low = s.H - s.ground + 14; s.layers.rock ??= piece(p, Math.min(3, s.scale));
  const first = MIDDLE + view + (round % ROUNDS) * STEP;
  for (let y = first - Math.ceil((first - top) / HIGH) * HIGH; y < low; y += HIGH) c.drawImage(s.layers.rock, LEFT, y, WIDE, HIGH);
  // Hand and foot take the same holds, one after the other: the foot comes three steps later.
  for (const [d, up] of [[-1, REACH], [1, REACH - HALF]]) for (let k = -7; k <= 7; k += 1) {
    const x = d * (HAND + FOOT) * 0.5 * COS + WALL * SIN; const y = MIDDLE - (up + k * STEP - view); const which = (((k + round) % ROUNDS) + ROUNDS) % ROUNDS;
    if (y > top && y < low) ledge(c, p, x + 0.6, y + 1.8, 6 + 2 * noise(which * 3.1 + d), noise(which * 1.7 + d * 5));
  }
}
function rope(c, { p, ground }, [x, y], t) {
  c.strokeStyle = p.pop; c.lineWidth = 1.7; c.beginPath(); c.moveTo(x + 5, y - 6); c.bezierCurveTo(x + 14, y - 22, 14 + 1.6 * Math.sin(TAU * t), y - 46, 15, -ground - 10); c.stroke();
}

export const climb = { pose: climbing, place: 'rock', seconds: 8, rest: 0.1, shade: 0 };
