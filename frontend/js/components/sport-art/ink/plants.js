// What grows in the ink landscape: grass and reeds, bamboo, pines on a ridge; and the water they stand in.
import { coarse } from '../brush.js';
import { clamp, mid, mix, noise } from '../drawing.js';

const LOOP = 500; // so wide is the shore, then it begins again
const place = (x, way) => ((((x - way + 250) % LOOP) + LOOP) % LOOP) - 250;
const wind = (s, x, own, strong = 1) => strong
  * (0.5 * Math.sin(s.time * 0.8 - x * 0.02) + 0.22 * Math.sin(s.time * 1.5 - x * 0.05 + own) + 0.28 * Math.sin(s.time * 0.31 + 1));

// Tufts [x, width, how many, height] become single blades.
const clump = (tufts, bladesOnly) => tufts.flatMap(([x, wide, many, high], g) => Array.from({ length: many }, (_, i) => {
  const n = (k) => noise(g * 37 + i * 5.3 + k); const side = (i + 0.5) / many - 0.5 + (n(1) - 0.5) * 0.25;
  return {
    x: x + side * wide, y: 1 + 4 * n(2), high: high * (0.5 + 0.5 * n(3)) * (1 - 0.7 * side * side), lean: side * 26 + 5 * (n(4) - 0.5),
    kind: bladesOnly ? 'blade' : n(5) > 0.62 ? 'head' : n(5) > 0.3 ? 'blade' : 'bent', tone: n(6), seed: g * 31 + i * 7,
  };
}));
export const REEDS = clump([[-212, 44, 7, 104], [-150, 40, 6, 78], [-104, 24, 3, 46], [98, 34, 5, 50], [196, 40, 5, 70]]);
export const GRASS = clump([[-218, 30, 5, 62], [-170, 36, 4, 28], [-112, 30, 4, 40], [-30, 24, 3, 18], [96, 30, 4, 42], [150, 26, 3, 22], [204, 30, 4, 54]]);
export const MEADOW = clump([[-222, 40, 6, 30], [-160, 34, 5, 22], [-108, 40, 5, 34], [-40, 26, 3, 14], [84, 30, 4, 24], [124, 20, 3, 34], [186, 40, 5, 28]], true);
// The same reeds on the other shore, `y` high up: small, single blades.
export const farAway = (list, y) => list.map((p) => ({ ...p, kind: 'blade', high: p.high * 0.3, lean: p.lean * 0.3, y: y + p.y * 0.4, thin: true }));

export function plants(s, list, tones, way, strong) {
  const left = -(s.x / s.k) - 30;
  for (const p of list) {
    const x = place(p.x, way); if (x < left || x > 140) continue;
    const bow = p.lean + p.high * 0.2 * wind(s, x, p.seed, strong) - p.high * 0.05; const top = p.high * (1 - 0.004 * Math.abs(bow));
    const at = (u) => [x + bow * u ** 1.9, p.y - top * u]; const line = [at(0), at(0.35), at(0.65), at(0.88), at(1)]; const colour = tones[Math.floor(p.tone * (tones.length - 0.01))];
    if (p.kind === 'bent') { const [bx, by] = at(1); const d = bow < 0 ? -1 : 1; line.push([bx + d * 0.09 * p.high, by + 0.03 * p.high], [bx + d * 0.19 * p.high, by + 0.15 * p.high]); }
    const thick = (p.thin ? 0.45 : 0.8) + p.high * 0.008;
    coarse(s, line, (u) => thick * (1.15 * Math.sin(Math.min(1, u * 0.86 + 0.14) * Math.PI) ** 0.7 + 0.12), colour, 1, { wet: 0.4, dry: 1.2, hairs: 4, seed: p.seed, soft: 1, steps: 20 });
    if (p.kind !== 'head') continue;
    const [a, b] = [at(0.87), at(1.03)];
    coarse(s, [a, mid(a, b, 0.5), b], (u) => 0.5 + 2.1 * Math.sin(u * Math.PI) ** 0.6, colour, 1, { wet: 0.55, dry: 1.1, hairs: 6, seed: p.seed + 3, soft: 1, steps: 12 });
  }
}

// ---- bamboo: every joint is one short stroke, the knot between two of them stays free

const STALKS = [{ x: -218, wide: 3.9, lean: 10, tone: 0, seed: 3 }, { x: -192, wide: 2.3, lean: -4, tone: 1, seed: 11 }, { x: -148, wide: 3, lean: 9, tone: 0, seed: 23 }];
export function bamboo(s, tones) {
  for (const b of STALKS) {
    const sway = b.lean + 7 * wind(s, b.x, b.seed, 0.8); const at = (v) => [b.x + sway * (v / 160) ** 1.8, 6 - v];
    for (let v = 0, i = 0; v < 168; i += 1) {
      const long = 25 + 9 * noise(b.seed + i); const [p, q] = [at(v + 0.9), at(v + long - 0.9)]; const w = b.wide * (1 - v / 420);
      coarse(s, [p, mid(p, q, 0.5), q], (u) => w * (0.86 + 1.2 * (u - 0.5) ** 2), tones[b.tone], 1, { wet: 0.12, dry: 1.5, hairs: 8, seed: b.seed + i * 3, soft: 1, steps: 16 });
      if (i > 1 && noise(b.seed + i * 5.7) > 0.42) leaves(s, q, noise(b.seed + i * 2.2) > 0.5 ? 1 : -1, tones[2], b.seed + i);
      v += long;
    }
  }
}
function leaves(s, [x, y], side, colour, seed) {
  const { c } = s; c.save(); c.translate(s.x + x * s.k, s.ground + y * s.k); c.scale(s.k, s.k); c.fillStyle = colour;
  for (let j = 0; j < 2 + Math.floor(noise(seed) * 2.6); j += 1) {
    const long = 15 + 12 * noise(seed + j * 3.1); const a = 0.42 + j * 0.42 + 0.2 * noise(seed + j) + 0.12 * wind(s, x + j * 30, seed + j);
    const [dx, dy] = [side * Math.cos(a), Math.sin(a)]; const w = 1.2 + 0.7 * noise(seed + j * 7); const [ox, oy] = [side * (2 + j * 2.6), 1 + j * 0.8];
    const q = (u, v) => [ox + dx * long * u - dy * v * w, oy + dy * long * u + dx * v * w + 3 * u * u];
    c.beginPath(); c.moveTo(...q(0, 0)); c.bezierCurveTo(...q(0.25, 1.3), ...q(0.6, 1.1), ...q(1, 0)); c.bezierCurveTo(...q(0.6, -0.9), ...q(0.25, -1.3), ...q(0, 0)); c.fill();
  }
  c.restore();
}

// ---- pines on a ridge, painted with it: a stem and short hanging dabs. With `snow` every branch carries some.

export const onSheet = (c) => ({ c, x: 0, ground: 0, k: 1 });
export function pine(s, x, y, high, colour, seed, snow) {
  const rows = Math.max(4, Math.round(high / (snow ? 5 : 3.6)));
  coarse(s, [[x, y], [x, y - high * 0.5], [x, y - high]], (u) => (snow ? 1.2 : 0.75) * (1 - u) + 0.3, colour, 1, { wet: 0.6, dry: 1.4, hairs: 3, seed, soft: 1 });
  for (let i = rows; i >= 1; i -= 1) for (const d of [-1, 1]) {
    const long = high * 0.3 * (i / rows) ** 0.83 * (0.72 + 0.45 * noise(seed + i * 3 + d)); const top = y - high + (i / (rows + 0.75)) * high * 0.93; const w = snow ? 0.4 + high * 0.028 : 1.05;
    const branch = (up) => [[x - d * 0.4, top - 0.7 - up], [x + d * long * 0.5, top + long * 0.18 - up], [x + d * long, top + long * 0.58 - up]];
    coarse(s, branch(0), (u) => 0.27 + w * Math.sin((0.25 + u * 0.75) * Math.PI), colour, 1, { wet: 0.4, dry: 1.1, hairs: 3, seed: seed + i * 5 + d, soft: 1 });
    if (snow) coarse(s, branch(w * 0.95), (u) => w * 0.72 * Math.sin((0.2 + u * 0.8) * Math.PI), snow, 1, { wet: 0.7, dry: 1.3, hairs: 3, seed: seed + i * 7 + d, soft: 1 });
  }
}
// For hills(..., more): pines [x, height] on the range.
export const pines = (list) => (c, s, line) => {
  const { dark, accent, land = accent, from, paper } = s.colours; const colour = dark ? mix(land, from, 0.85) : mix(land, paper, 0.8);
  list.forEach(([x, high], n) => pine(onSheet(c), x, line(x) + 4, high, colour, n * 13 + 2));
};

// ---- water: dry level strokes that wander slowly

export function water(s, tones, way, from, to) {
  for (let i = 0; i < 19; i += 1) {
    const v = i / 18; const y = from + (to - from) * v ** 1.3; const x = place(-240 + 480 * noise(i * 4.7), way * (0.5 + 0.6 * v));
    const long = (26 + 60 * noise(i * 2.9)) * (0.6 + 0.7 * v); const b = Math.sin(s.time * 0.9 + i * 1.9);
    s.c.globalAlpha = clamp((x + 250) / 30) * clamp((230 - x) / 30) * (0.5 + 0.4 * v);
    coarse(s, [[x - long / 2, y + 0.5 * b], [x - long / 6, y - 0.7 * b], [x + long / 6, y + 0.7 * b], [x + long / 2, y - 0.5 * b]],
      (u) => (0.5 + 1.1 * v) * Math.sin(u * Math.PI) ** 0.5 + 0.15, tones[i % 2], 1, { wet: 0.25, dry: 1.15, hairs: 4, seed: i * 5, soft: 1, steps: 20 });
  }
  s.c.globalAlpha = 1;
}
