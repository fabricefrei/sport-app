// How the picture on Training is painted: a person as one thin stroke of the brush, from the hand over the back to the toe,
// inside a circle whose dry end turns into birds. Now and then a few birds also come loose from the person. They are slow
// on purpose. Everything is painted anew in every picture; what looks like chance comes from fixed numbers (noise), so
// that it stays the same from one picture to the next.
import {
  TAU, beside, bird, blob, clamp, curve, ease, even, frac, longer, mid, mix, noise, rad, soften, wingbeat,
} from './drawing.js';
import { chains } from './score.js';

const FINISHED = 9; // seconds: with reduced motion the picture stands there as painted by then

// ---- strokes

// How much of a stroke is on the paper at t: begun at `start`, painted within `seconds`, quick first, then slower.
const painted = (t, start, seconds) => { const v = clamp((t - start) / seconds); return ease(v) * 0.6 + (1 - (1 - v) ** 2) * 0.4; };
// A knee or an elbow as a soft bow, `pull` = how close the line comes to the joint.
const bowed = ([a, joint, b], pull) => [a, mid(mid(a, b, 0.5), joint, pull), b];

// A coarse brush along a line, bristle by bristle: full of ink up to `wet`, then more and more bristles lift off the paper.
// `width(u)` is half the width at u (0 to 1); `share` how much of the stroke is painted yet.
function coarse(s, line, width, colour, share, { wet, dry = 1.05, hairs, seed, soft = 2 }) {
  if (share < 0.04) return;
  const { c, k } = s; const n = 48;
  const way = even(curve(soften(line, soft), 4), n).map(([x, y]) => [s.x + x * k, s.ground + y * k]);
  const begin = (u) => Math.sqrt(1 - (1 - Math.min(1, u / 0.06)) ** 2) * 0.8 + 0.2; const wide = (u) => width(u) * begin(u) * k;
  const rough = (u, q) => 1 + ease(u * 6) * (0.06 * Math.sin(u * 13 + seed * 5 + q) + 0.03 * Math.sin(u * 37 + seed + q * 3));
  const [one, other] = [beside(way, (u) => wide(u) * rough(u, 0)), beside(way, (u) => -wide(u) * rough(u, 2))];
  Object.assign(c, { fillStyle: colour, strokeStyle: colour, lineCap: 'round', lineJoin: 'round' });

  const last = Math.floor(n * share); const full = Math.min(last, Math.round(n * wet));
  if (full > 1) { c.beginPath(); blob(c, [...one.slice(0, full + 1), ...other.slice(0, full + 1).reverse()]); c.fill(); }
  // The bristles, in short sections, because the stroke gets thinner along its way.
  const SECTION = 4; const sections = Array.from({ length: Math.ceil(n / SECTION) }, () => []);
  for (let h = 0; h < hairs; h += 1) {
    const q = clamp((h + 0.5) / hairs + ((noise(seed + h * 3.1) - 0.5) * 0.5) / hairs); const rim = Math.abs(q - 0.5) * 2;
    const load = 0.55 + 0.75 * noise(seed * 2 + h * 7.3) - 0.22 * rim ** 3; const past = noise(seed + h * 1.9) * 5;
    for (let i = Math.max(0, full - 5); i < last; i += 1) {
      const u = i / n; const spent = clamp((u - wet) / (dry - wet)) / load;
      const lifted = spent > 0.12 && noise(seed + h * 9.1 + Math.floor((i + past) / 5) * 1.37) < spent * 0.92 - 0.08;
      if (lifted && u > 0.8) break;
      if (!lifted) sections[Math.floor(i / SECTION)].push([mid(one[i], other[i], q), mid(one[i + 1], other[i + 1], q)]);
    }
  }
  sections.forEach((bits, i) => {
    if (!bits.length) return;
    c.lineWidth = Math.max(0.4, ((wide((i * SECTION + SECTION / 2) / n) * 2) / hairs) * 1.3); c.beginPath();
    let end = null;
    for (const [a, b] of bits) { if (!end || end[0] !== a[0] || end[1] !== a[1]) c.moveTo(...a); c.lineTo(...b); end = b; }
    c.stroke();
  });
}

// ---- the person

// The joints now; free hands and feet (`trail`: arms, legs) follow the body a little later.
function bodyNow({ info, clock }, J) {
  const C = chains(J); const [arms, legs] = info.trail ?? [0, 0]; const d = [C.head[0] - C.up[0], C.head[1] - C.up[1]]; const n = Math.hypot(...d) || 1;
  const body = { legs: C.legs, arms: C.arms.map((l) => l.slice(-3)), spine: C.spine, head: C.head, up: C.up, away: [d[0] / n, d[1] / n] };
  if (!arms && !legs) return body;
  const [soon, late] = [0.05, 0.1].map((s) => chains(info.pose(frac(clock.phase - (s * clock.pace) / Math.max(0.9, info.seconds)))));
  const trail = (line, l1, l2, share) => line.map((q, i) => {
    const v = i / (line.length - 1); if (v < 0.5) return mid(q, l1[i], share * v * 2);
    return mid(mid(q, l1[i], share), mid(q, l2[i], share), v * 2 - 1);
  });
  body.legs = C.legs.map((l, i) => trail(l, soon.legs[i], late.legs[i], legs));
  body.arms = body.arms.map((l, i) => trail(l, soon.arms[i].slice(-3), late.arms[i].slice(-3), arms));
  body.head = mid(C.head, soon.head, 0.7 * legs);
  return body;
}

function paintPerson(s, J, B, t, { ink, wash }) {
  const [near, far] = J.reach ?? [21, 17]; const [grip, gripFar] = J.grip ?? [8, 6]; const pull = J.knees ?? 0.6;
  const back = [...B.spine].reverse().slice(1, -1); const neck = (by) => [B.up[0] + B.away[0] * by, B.up[1] + B.away[1] * by];
  const swing = (side, arm, elbow, by, leg) => [
    ...longer(bowed(B.arms[side], elbow), arm).reverse().slice(0, -1), neck(by), ...back, ...longer(bowed(B.legs[side], pull), leg),
  ];
  // Only a breath of the far side, then the one stroke, then the head: a short dab, never a ball.
  coarse(s, swing(1, gripFar, 0.9, 2, far), (u) => 0.4 + 2.5 * Math.sin(Math.min(1, u * 1.05) * Math.PI) ** 0.7, wash, painted(t, 1.15, 0.5),
    { wet: 0, dry: 0.95, hairs: 8, seed: 5 });
  const pressure = (u) => (u < 0.24 ? 0.5 + 3.1 * ease(u / 0.24) : 0.35 + 4.5 * Math.sin(0.78 + ((u - 0.24) / 0.76) * 2.36) ** 1.1);
  coarse(s, swing(0, grip, 0.92, 2.5, near), pressure, ink, painted(t, 1.45, 0.85), { wet: 0.36, hairs: 12, seed: 13, soft: 3 });
  const r = 5.3; const [[x, y], [vx, vy]] = [B.head, B.away];
  const dab = [[x - vx * r * 0.7 - vy * r * 0.35, y - vy * r * 0.7 + vx * r * 0.35], [x + vx * 0.1, y], [x + vx * r * 0.75 + vy * r * 0.3, y + vy * r * 0.75 - vx * r * 0.3]];
  coarse(s, dab, (u) => r * (0.42 + 0.6 * Math.sin(Math.min(1, u * 0.86 + 0.12) * Math.PI)), ink, painted(t, 2.3, 0.22), { wet: 0.8, dry: 1.3, hairs: 12, seed: 31, soft: 1 });
}

// What the person holds or stands on, behind or before the person.
function paintGear(s, draw, colour, t) {
  if (!draw || t < 1.1) return;
  const { c, k } = s; c.save(); c.globalAlpha = ease((t - 1.1) / 0.6); c.translate(s.x, s.ground); c.scale(k, k);
  Object.assign(c, { fillStyle: colour, strokeStyle: colour, lineWidth: 1.6 / k, lineCap: 'round', lineJoin: 'round' });
  draw(c, s); c.restore();
}

// ---- birds

// One bird on its way: `path(v)` gives where it is at v, `turned` how far it already looks where it flies.
function flying(c, path, v, r, flap, lean, turned = 1) {
  const [x, y] = path(v); const [nx, ny] = path(v + 0.012); const d = Math.hypot(nx - x, ny - y) || 1;
  const dx = -0.9 * (1 - turned) + ((nx - x) / d) * turned; const dy = -0.43 * (1 - turned) + ((ny - y) / d) * turned; const n = Math.hypot(dx, dy) || 1;
  bird(c, x, y, r, dx / n, dy / n, flap, lean);
}
// Birds beat their wings for a while, then glide.
// With `loop` (seconds) everything about them comes round after that time (the widget's animations, widget-loops.js).
const turning = (speed, loop) => (loop ? (TAU * Math.round((speed * loop) / TAU)) / loop : speed);
const beating = (t, speed, own, share) => wingbeat(t * speed + own) * share + 0.95 * (1 - share);

// Birds that come loose from the person and glide off slowly to the left, in small strings. `nest` = the person at rest:
// a bird that has left does not swing along with the body any more.
const PLACES = [['spine'], ['legs', 1], ['spine'], ['legs', 0], ['spine'], ['arms', 1]];
function looseBirds(s, t, now, nest, tones, boat) {
  const { c, k, still, loop } = s; const flocks = tones.map(() => []);
  const spot = (body, [part, side], u, q) => {
    const line = part === 'spine' ? body.spine : body[part][side]; const v = clamp(u) * (line.length - 1.001); const i = Math.floor(v);
    const [a, b] = [line[i], line[i + 1]]; const [x, y] = mid(a, b, v - i); const d = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    return [s.x + (x - ((b[1] - a[1]) / d) * q) * k, s.ground + (y + ((b[0] - a[0]) / d) * q) * k];
  };
  PLACES.forEach((place, h) => {
    const seconds = loop ?? 9.5 + 2.5 * noise(h * 2.1); const from = 0.12 + 0.7 * noise(h * 5.3 + 7); const wave = noise(h * 4.1) * TAU;
    const reach = 175 + 105 * noise(h * 8.7); const rise = 22 + 46 * noise(h * 6.3); const spine = place[0] === 'spine';
    const outside = spine ? -1 : place[0] === 'legs' ? 0.5 * (1 - from) : 0;
    for (let j = 0; j < 3 + (h % 3); j += 1) {
      const round = still ? (h * 0.618 + 0.2) % 1 : (t - 2.7 - h * (loop ? loop / PLACES.length : 1.1)) / seconds - j * 0.045; if (round < 0) continue;
      const a = frac(round); const v = clamp((a - 0.05) / 0.95); const side = (j % 2 ? 1 : -1) * Math.ceil(j / 2);
      const q = outside * (4.4 + 1.6 * noise(h + j * 7.9)) + (noise(h * 3 + j * 5.1) - 0.5) * 1.5; const u = from + side * 0.15;
      const left = spot(nest, place, u, q); if (boat) left[0] -= 42;
      const home = mid(spot(now, place, u, q), left, ease(v * (boat ? 5 : 9)));
      const path = (w) => [home[0] - reach * (0.5 * w + 0.5 * w ** 1.8) + side * 4 * ease(w * 3),
        home[1] - rise * w ** 1.1 + side * 9 * ease(w * 3) + (Math.sin(w * 5 + wave) - Math.sin(wave)) * 11 * w];
      const r = 4.1 * (0.88 + 0.4 * noise(h * 3 + j)) * (1 + 0.3 * ease(v * 4)) * (1 - ease((v - 0.62) / 0.38)) * ease(clamp(a / 0.06) * 1.4);
      if (r < 0.5) continue;
      const share = v < 0.12 ? 1 : ease((Math.sin(t * turning(1.25, loop) + h * 2 - j * 0.35) - 0.25) / 0.4);
      flocks[j === 0 && h % 2 === 0 ? 1 : (h + j) % 4 === 3 ? 2 : 0]
        .push([path, v, r, beating(t, turning(9.5, loop), j * 1.1 + h, share), 0.12 + 0.4 * (0.5 + 0.5 * Math.cos(v * 5 + wave)), ease(v * 9)]);
    }
  });
  flocks.forEach((flock, i) => { if (!flock.length) return; c.fillStyle = tones[i]; c.beginPath(); for (const one of flock) flying(c, ...one); c.fill(); });
}

// ---- the circle

// Painted from the left over the bottom, open at the upper left. `out` = how far beside the middle of the stroke.
function onCircle(s, u, out = 0) {
  const a = rad(172 - 292 * u); const r = s.H * 0.405 * (1.01 + 0.028 * Math.sin(a * 2 + 0.6) + 0.05 * u) + out;
  return [s.x - 8 + Math.cos(a) * r * 1.05, s.H * 0.505 + Math.sin(a) * r * 0.97];
}
function paintCircle(c, s, share) {
  const n = 150; const wet = 0.26; const dry = 0.98; const hairs = 42; const edges = [[], []];
  for (let i = 0; i <= n; i += 1) {
    const u = i / n; const w = 5.828 * (0.5 + 0.5 * ease(u * 9)) * (1 - 0.6 * u ** 1.5) * (1 + 0.13 * Math.sin(u * 11 + 1));
    edges[0].push(onCircle(s, u, w)); edges[1].push(onCircle(s, u, -w * 0.62));
  }
  const end = Math.max(1, Math.round(n * share)); const full = Math.min(end, Math.round(n * wet));
  Object.assign(c, { fillStyle: s.colours.partner, strokeStyle: s.colours.partner, lineCap: 'round', lineJoin: 'round' });
  if (full > 0) {
    const [a, b] = edges.map((line, side) => line.slice(0, full + 1).map(([x, y], i) => { const z = (noise(4 + side * 50 + i * 1.7) - 0.5) * 0.45; return [x + z, y + z]; }));
    const [first, second] = [mid(a[0], b[0], 0.5), mid(a[1], b[1], 0.5)]; const cap = [first[0] + (first[0] - second[0]) * 1.7, first[1] + (first[1] - second[1]) * 1.7];
    c.beginPath(); blob(c, [cap, ...a, ...b.reverse()]); c.fill();
  }
  if (end <= full) return;
  const [one, other] = edges; const thin = Math.hypot(one[full][0] - other[full][0], one[full][1] - other[full][1]) / hairs;
  for (let h = 0; h < hairs; h += 1) { // the hairs of the brush run dry one after the other
    const load = wet + (dry - wet) * (0.25 + 0.95 * noise(4 + h * 3.7) ** 0.8); let on = false;
    c.lineWidth = Math.max(0.35, thin * (1.55 + 0.9 * noise(8 + h))); c.beginPath();
    for (let i = Math.max(0, full - 3); i <= end; i += 1) {
      const u = i / n; const spent = (u - wet) / Math.max(0.01, load - wet);
      if (u > load || (spent > 0.35 && noise(4 + h * 9.1 + Math.floor(i / 3) * 1.3) < (spent - 0.35) * 0.75)) { on = false; continue; }
      const q = mid(one[i], other[i], (h + 0.5) / hairs); if (on) c.lineTo(...q); else c.moveTo(...q); on = true;
    }
    c.stroke();
  }
}
// The dry end of the circle turns into birds.
function circleBirds(s, t) {
  const { c, still, loop } = s; c.fillStyle = s.colours.partner; c.beginPath();
  for (let i = 0; i < 26; i += 1) {
    const round = still ? (i * 0.618) % 1 : (t - 1.5) / (loop ?? 8.5) - ((i * 0.618) % 1) * 0.82; if (round < 0) continue;
    const a = frac(round); const u = 0.76 + 0.24 * noise(i * 3.7); const out = (noise(i * 5.1) - 0.5) * 8; const home = onCircle(s, u, out);
    const wave = noise(i * 4.1) * TAU; const reach = 105 + 75 * noise(i * 8.7); const rise = -4 + 26 * noise(i * 6.3);
    const path = (v) => mid(onCircle(s, u + v * 0.3, out), [home[0] - reach * (0.45 * v + 0.55 * v ** 1.7),
      home[1] - rise * v + (Math.sin(v * 4.5 + wave) - Math.sin(wave)) * 9 * v], ease(v * 2.4)); // first along the circle, then free
    const r = (2.4 + 2.6 * ease(a * 3) * (0.6 + 0.6 * noise(i * 2.9))) * ease(a * 9) * (1 - ease((a - 0.62) / 0.38)); if (r < 0.4) continue;
    flying(c, path, a, r, beating(t, turning(10, loop), i * 2.3, ease((Math.sin(t * turning(1.3, loop) + i) - 0.1) / 0.4)), 0.12 + 0.4 * noise(i * 1.9));
  }
  c.fill();
}

// The red seal of a painter, here with a bird: it is set at the end, with a small bounce.
function seal(s, t, up) {
  const set = clamp((t - 2.9) / 0.22); if (!set) return;
  const { c, colours } = s; const z = 1.7 - 0.7 * set ** 2;
  c.save(); c.translate(s.W - 24.5, s.ground - up + 8.5); c.scale(z, z); c.translate(-8.5, -8.5); c.rotate(-0.05); c.globalAlpha = set;
  c.fillStyle = colours.accent; c.beginPath(); c.roundRect(0, 0, 17, 17, 3.4); c.fill();
  c.fillStyle = colours.dark ? colours.to : '#ffffff'; c.beginPath(); bird(c, 8.4, 8.8, 6.4, -0.86, -0.5, 0.95, 0.25); c.fill();
  c.restore();
}

// ---- the picture

const newCanvas = () => (globalThis.document ? document.createElement('canvas') : new OffscreenCanvas(1, 1)); // in a worker there is no document

// Paints one picture after the other of the same movement: { c, W, H, x, ground, k, scale, colours, info, still, clock }.
// `only` paints one part alone, for the widget's animations: 'circle', 'circleBirds', 'looseBirds' or 'person'.
export function painter() {
  let nest = null; let sheet = null; // the finished circle is kept, painting it is the most work
  const layCircle = (s, share) => {
    const key = `${s.colours.partner} ${s.scale}`;
    if (sheet?.key !== key || !sheet.done) {
      const canvas = sheet?.canvas ?? newCanvas(); const scale = Math.min(2, s.scale);
      canvas.width = Math.round(s.W * scale); canvas.height = Math.round(s.H * scale);
      const c = canvas.getContext('2d'); c.scale(scale, scale); paintCircle(c, s, share);
      sheet = { canvas, key, done: share >= 1 };
    }
    s.c.globalAlpha = s.colours.dark ? 0.8 : 0.86; s.c.drawImage(sheet.canvas, 0, 0, s.W, s.H); s.c.globalAlpha = 1;
  };
  return (s) => {
    const { c, info, clock, colours } = s; const t = s.still ? FINISHED : clock.time; const share = ease((t * 0.85) / 1.25);
    if (info.circleOnly) { if (!s.only) { layCircle(s, share); circleBirds(s, t); } return; }
    const { dark, accent, from, paper } = colours; const J = info.pose(clock.phase); const now = bodyNow(s, J);
    const ink = dark ? '#F4F0FA' : mix(accent, '#0d0a14', 0.2); const wash = dark ? mix(accent, from, 0.6) : mix(accent, paper, 0.4);
    const gear = dark ? mix(accent, '#ffffff', 0.7) : mix(accent, paper, 0.6);
    const has = (part) => !s.only || s.only === part; const person = has('person');
    if (person) paintPerson(s, J, now, t, { ink, wash });
    c.globalCompositeOperation = 'destination-over'; // under what is there already
    if (person) paintGear(s, J.behind, gear, t);
    if (has('circle')) layCircle(s, share);
    c.globalCompositeOperation = 'source-over';
    if (has('circleBirds')) circleBirds(s, t);
    if (has('looseBirds')) {
      nest ??= chains(info.pose(info.rest));
      looseBirds(s, t, now, nest, [ink, ink, accent], J.boat);
    }
    if (person) paintGear(s, J.before, gear, t);
    seal(s, t, J.boat ? 40 : 13);
  };
}
