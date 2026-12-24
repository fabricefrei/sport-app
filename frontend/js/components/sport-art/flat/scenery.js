// What the flat landscapes are put together from. Every piece gets s = { c, p (palette.js), g (the ground), W, H, x (where the
// person stands) }. Pieces of a landscape that passes by are drawn on a tile as wide as TILE, which repeats.
import { TAU, disk, flat, mid, mix, rad } from '../drawing.js';
import { WHITE } from './palette.js';

export const TILE = 520;

// ---- plain shapes

export const box = (c, x, y, w, h, r = 0) => { c.beginPath(); c.roundRect(x, y, w, h, r); c.fill(); };
export const oval = (c, x, y, w, h) => { c.beginPath(); c.ellipse(x, y, w, h, 0, 0, TAU); c.fill(); };
export const mound = (c, x, y, w, h) => { c.beginPath(); c.ellipse(x, y, w, h, 0, Math.PI, TAU); c.fill(); };
export function line(c, colour, width, ...points) {
  Object.assign(c, { strokeStyle: colour, lineWidth: width, lineCap: 'round', lineJoin: 'round' });
  c.beginPath(); points.forEach((q, i) => (i ? c.lineTo(...q) : c.moveTo(...q))); c.stroke();
}
export const area = (c, colour, ...points) => { c.fillStyle = colour; flat(c, points); c.fill(); };
export function shaded(c, y0, y1, ...colours) { // from the first colour above to the last below
  const q = c.createLinearGradient(0, y0, 0, y1); colours.forEach((colour, i) => q.addColorStop(i / (colours.length - 1), colour)); return q;
}
function glow(c, x, y, colour, r0, r1, strength) {
  const q = c.createRadialGradient(x, y, r0, x, y, r1); q.addColorStop(0, colour + strength); q.addColorStop(1, `${colour}00`); return q;
}
function mesh(c, colour, [a, b, d, e], across, down) { // a net between four corners
  c.save(); c.globalAlpha *= 0.55;
  for (let i = 0; i <= across; i += 1) line(c, colour, 0.7, mid(a, b, i / across), mid(e, d, i / across));
  for (let i = 0; i <= down; i += 1) line(c, colour, 0.7, mid(a, e, i / down), mid(b, d, i / down));
  c.restore();
}

// ---- sky and land

export function sky({ c, p, g, W, H, x }, [sx, sy, r] = [x + 4, g - 92, 38], low = g) {
  c.fillStyle = shaded(c, 0, low, ...p.sky); c.fillRect(0, 0, W, H);
  c.fillStyle = glow(c, sx, sy, p.sun, r * 0.6, r * 2.4, p.dark ? '55' : '99'); c.fillRect(0, 0, W, H);
  c.fillStyle = p.sun; disk(c, [sx, sy], r);
}
export function clouds({ c, p }) {
  c.fillStyle = mix(WHITE, p.sky[0], p.dark ? 0.14 : 0.6);
  for (const [x, y, k] of [[124, 52, 0.9], [262, 26, 0.7], [430, 60, 0.8]]) {
    c.beginPath(); c.roundRect(x, y, 46 * k, 11 * k, 5.5 * k); c.roundRect(x + 11 * k, y - 7 * k, 24 * k, 14 * k, 7 * k); c.fill();
  }
}
// Rolling hills up to `up` above the ground, `high` between top and bottom, `n` of them on a tile.
export function hill({ c, p, g, W, H }, k, up, high, n, shift = 0, colour = p.land(k)) {
  const end = Math.max(TILE, W); c.fillStyle = colour; c.beginPath(); c.moveTo(0, H);
  for (let x = 0; x <= end + 6; x += 6) {
    const a = (x / TILE) * TAU; c.lineTo(x, g - up - high * (0.6 * Math.sin(a * n + shift) + 0.4 * Math.sin(a * (n + 1) + 1.3 + shift)));
  }
  c.lineTo(end + 6, H); c.closePath(); c.fill();
}
export const hills = (s, high = 1) => { hill(s, 0.1, 22 * high, 15, 2, 0.4); hill(s, 0.18, 8, 8, 3, 1.4); };
// Mountains with snow on their tops: [x, height above `up`].
export function mountains({ c, p, g, H }, k, up, list, cap = mix(WHITE, p.land(0.05), p.dark ? 0.35 : 0.8)) {
  const tops = list.map(([x, h]) => [x, g - up - h]); const last = tops[tops.length - 1];
  area(c, p.land(k), [-4, H], [-4, tops[0][1]], ...tops, [TILE + 4, last[1]], [TILE + 4, H]);
  c.fillStyle = cap;
  for (let i = 1; i < tops.length - 1; i += 1) {
    const top = tops[i]; if (top[1] > tops[i - 1][1] || top[1] > tops[i + 1][1]) continue;
    const right = mid(top, tops[i + 1], 0.34); const left = mid(top, tops[i - 1], 0.34); const w = right[0] - left[0];
    flat(c, [top, right, [left[0] + w * 0.72, right[1] - 5], [left[0] + w * 0.5, Math.max(right[1], left[1]) + 1], [left[0] + w * 0.26, left[1] - 5], left]); c.fill();
  }
}
// The ground in front, lighter towards the lower edge.
export function ground({ c, p, g, W, H }, k = 0.3) { c.fillStyle = shaded(c, g, H, p.land(k), p.land(k * 0.6)); c.fillRect(-20, g, W + 40, H - g + 40); }

// ---- plants: [x, height]. On a tile, what reaches over its edge is drawn on the other side too.

const everywhere = (list, draw) => { for (const [x, h] of list) for (const d of [-TILE, 0, TILE]) draw(x + d, h); };
export function trees({ c, p, g }, list, k = 0.3, up = 0) {
  everywhere(list, (x, h) => {
    const y = g - up; c.fillStyle = p.land(k + 0.1); box(c, x - 1.3, y - h * 0.55, 2.6, h * 0.55 + 1, 1); c.fillStyle = p.land(k); oval(c, x, y - h * 0.68, h * 0.27, h * 0.36);
  });
}
export function pines({ c, p, g }, list, k, up, snow) {
  everywhere(list, (x, h) => {
    const y = g - up; c.lineJoin = 'round'; c.lineWidth = 2;
    for (const [low, w, top] of [[0, 0.3, 0.5], [0.24, 0.24, 0.74], [0.5, 0.17, 1]]) {
      c.fillStyle = p.land(k); c.strokeStyle = c.fillStyle; flat(c, [[x - h * w, y - h * low], [x, y - h * top], [x + h * w, y - h * low]]); c.stroke(); c.fill();
      const edge = y - h * (top - (top - low) * 0.42); if (snow) area(c, snow, [x - h * w * 0.42, edge], [x, y - h * top - 1], [x + h * w * 0.42, edge]);
    }
  });
}
export const stones = ({ c, p, g }, list, k, flatness = 1.4) => { c.fillStyle = p.land(k); everywhere(list, (x, r) => mound(c, x, g + 1, r * flatness, r)); };
export function flower({ c, p, g }, x, k = 1.2) {
  const y = g + 1;
  const leaves = (list, colour) => {
    c.fillStyle = colour;
    for (const [turn, long] of list) {
      c.save(); c.translate(x, y - 15 * k); c.rotate(rad(turn)); c.beginPath(); c.moveTo(0, 0);
      c.quadraticCurveTo(-7 * k, -long * 0.55 * k, 0, -long * k); c.quadraticCurveTo(7 * k, -long * 0.55 * k, 0, 0); c.fill(); c.restore();
    }
  };
  leaves([[-52, 26], [48, 27], [-14, 40]], p.land(0.25)); leaves([[-32, 35], [27, 36], [6, 30]], p.land(0.34));
  area(c, p.land(0.42), [x - 9 * k, y - 16 * k], [x + 9 * k, y - 16 * k], [x + 6.6 * k, y], [x - 6.6 * k, y]);
}

// ---- indoors

export function wall({ c, p, g, W, H }) { c.fillStyle = shaded(c, 0, g, p.land(0.13), p.land(0.07)); c.fillRect(0, 0, W, H); }
// A window with the day behind it, in n panes.
export function windows(s, x0, y0, w, h, n, { gap = 4, sun = true } = {}) {
  const { c, p, x } = s; const pane = (w - gap * (n - 1)) / n;
  c.save(); c.beginPath(); for (let i = 0; i < n; i += 1) c.roundRect(x0 + i * (pane + gap), y0, pane, h, 3); c.clip();
  c.fillStyle = shaded(c, y0, y0 + h, p.sky[0], p.dark ? p.sky[1] : WHITE); c.fillRect(x0, y0, w, h);
  if (sun) { c.fillStyle = p.sun; disk(c, [x + 14, y0 + h * 0.4], 25); }
  const view = { ...s, g: y0 + h, H: y0 + h + 40 }; hill(view, 0.15, 13, 9, 2, 2.2); hill(view, 0.22, 5, 5, 3, 0.4); c.restore();
}
export function hall(s) { // the high strip of windows of a sports hall, and its floor with one line
  const { c, p, g, W } = s; wall(s); windows(s, -10, 22, W + 20, 34, 6, { gap: 6, sun: false });
  c.fillStyle = p.land(0.16); c.fillRect(0, g - 34, W, 34); ground(s, 0.34); c.fillStyle = p.pale(0.6); c.fillRect(0, g + 7, W, 1.8);
}
export function roundWindow(s, r = 74) { // with the hour behind it
  const { c, p, g, x } = s; const y = g - r; c.save(); c.beginPath(); c.arc(x, y, r, 0, TAU); c.clip();
  c.fillStyle = shaded(c, y - r, y + r, p.sky[0], mix(p.sun, p.sky[1], 0.55)); c.fillRect(x - r, y - r, 2 * r, 2 * r);
  c.fillStyle = p.sun; disk(c, [x + 14, y - 16], 26); c.translate(x - 220, 0); hill(s, 0.16, 32, 13, 2, 2.2); hill(s, 0.26, 18, 8, 3, 0.4); c.restore();
}
export function dumbbells({ c, p, g }, x) { // on their rack
  c.fillStyle = p.land(0.26); for (const y of [-46, -24]) box(c, x, g + y, 74, 3.2, 1.6); for (const d of [6, 64]) box(c, x + d, g - 52, 3.4, 52, 1.6);
  c.fillStyle = p.land(0.42);
  for (const y of [-46, -24]) for (const d of [4, 28, 52]) { c.fillRect(x + d + 4, g + y - 6, 10, 2); for (const e of [2, 13]) box(c, x + d + e, g + y - 9.8, 4, 9.6, 1.6); }
}

// ---- on the field, on the way

// A goal at the right edge, seen from the side.
export function goal({ c, p, g }, x, high, colour, striped) {
  mesh(c, p.land(0.5), [[x, g - high], [x + 44, g - high], [x + 62, g], [x, g]], 7, 6); line(c, colour, 3.2, [x + 60, g - high], [x, g - high], [x, g]);
  if (striped) for (let i = 0; i < 4; i += 1) line(c, p.pop, 3.2, [x, g - high + 6 + i * 14], [x, g - high + 11 + i * 14]);
}
export function net({ c, p, g }, x, top, low, colour) {
  mesh(c, p.land(0.5), [[x, g - top], [x + 90, g - top - 8], [x + 90, g - low - 4], [x, g - low]], 12, 5);
  line(c, p.pale(), 2.6, [x, g - top], [x + 90, g - top - 8]); line(c, colour, 3, [x, g], [x, g - top - 3]);
}
export function hoop({ c, p, g }, x) {
  line(c, p.land(0.46), 5, [x + 43, g], [x + 43, g - 112], [x + 29, g - 116]); c.fillStyle = p.pale(); box(c, x + 25, g - 138, 5, 42, 2);
  line(c, p.pop, 2.6, [x + 23, g - 104], [x, g - 104]); mesh(c, p.land(0.6), [[x, g - 103], [x + 22, g - 103], [x + 17, g - 84], [x + 5, g - 84]], 4, 3);
}
export function fence({ c, p, g, W }, high) {
  mesh(c, p.land(0.5), [[0, g - high], [W, g - high], [W, g], [0, g]], 34, 6);
  for (let x = 20; x < W; x += 80) line(c, p.land(0.42), 2, [x, g], [x, g - high - 2]); line(c, p.land(0.42), 2, [0, g - high - 1], [W, g - high - 1]);
}
export function stand({ c, p, g, W }, up, high) { // full of people
  const y = g - up; c.fillStyle = p.land(0.13); c.fillRect(0, y, W, high); c.fillStyle = p.land(0.24);
  for (let r = 0; r < 3; r += 1) for (let i = 0; i * 8 < W; i += 1) if ((i * 7 + r * 5) % 11 > 2) disk(c, [i * 8 + (r % 2) * 4, y + 6 + r * 8], 2.1);
}
export function floodlight({ c, p, g }, x, y) {
  line(c, p.land(0.3), 2.4, [x, g - 40], [x, y]); c.fillStyle = p.land(0.3); box(c, x - 11, y - 9, 22, 11, 2); c.fillStyle = p.sun; for (const d of [-6, 0, 6]) disk(c, [x + d, y - 3.5], 2);
}
export function lamp({ c, p, g }, x, high = 78) {
  line(c, p.land(0.44), 2.4, [x, g], [x, g - high]); c.fillStyle = p.land(0.44); box(c, x - 6, g - high - 3, 12, 3.4, 1.6); c.fillStyle = p.sun; disk(c, [x, g - high + 3.6], 4);
}
export function bench({ c, p, g }, x) {
  const k = p.land(0.46); for (const y of [13, 23]) line(c, k, 3, [x, g - y], [x + 34, g - y]); for (const d of [4, 30]) line(c, k, 2.4, [x + d, g], [x + d, g - 25]);
}
const HOUSES = [[0, 34, 50], [30, 26, 74], [60, 40, 40], [104, 22, 88], [130, 44, 56], [178, 30, 70], [214, 36, 44], [256, 24, 94], [284, 40, 60], [328, 30, 78], [362, 42, 48], [408, 26, 84], [438, 38, 54], [480, 38, 66]];
export const town = ({ c, p, g }) => HOUSES.forEach(([x, w, h], i) => { c.fillStyle = p.land(i % 2 ? 0.13 : 0.1); box(c, x, g - 12 - h, w, h + 30, 2); });

// ---- what the person moves on, a tile each

export const FLOORS = {
  path(s) {
    const { c, p, g } = s; ground({ ...s, W: TILE }, 0.3); c.fillStyle = p.land(0.4); c.fillRect(0, g - 1, TILE, 2.4);
    c.fillStyle = p.land(0.24); for (let i = 0; i < 12; i += 1) oval(c, (i * 97) % TILE, g + 7 + ((i * 5) % 9), 5 + (i % 3) * 3, 1.3);
  },
  road(s) {
    const { c, p, g } = s; ground({ ...s, W: TILE }, 0.3); c.fillStyle = p.land(0.52); c.fillRect(0, g - 1, TILE, 13);
    c.fillStyle = mix(WHITE, p.land(0.5), 0.7); for (let x = 0; x < TILE; x += 52) box(c, x, g + 5, 24, 2, 1);
  },
  grass: (s) => ground({ ...s, W: TILE }, 0.3),
  snow({ c, p, g, H }) {
    c.fillStyle = shaded(c, g, H, p.snow, mix(p.snow, p.paper, 0.5)); c.fillRect(0, g - 1, TILE, H);
    for (const y of [4.6, 8]) line(c, p.land(0.2), 1.2, [0, g + y], [TILE, g + y]); c.fillStyle = p.land(0.14); for (const [x, w] of [[60, 34], [240, 50], [430, 30]]) oval(c, x, g + 16, w, 2.4);
  },
  ice({ c, p, g, H }) {
    c.fillStyle = shaded(c, g, H, p.pale(0.95), p.land(0.12)); c.fillRect(0, g - 3, TILE, H);
    c.fillStyle = p.land(0.2); for (const [x, w] of [[40, 60], [190, 36], [300, 70], [450, 40]]) box(c, x, g + 6 + (x % 3) * 3, w, 1.3, 1);
  },
  water({ c, p, g, H }) {
    c.fillStyle = shaded(c, g, H, p.water, mix(p.water, p.paper, 0.55)); c.fillRect(0, g, TILE, H); c.globalAlpha = 0.65;
    for (let i = 0; i < 16; i += 1) { const x = (i * 131) % TILE; const y = g + 7 + ((i * 37) % 12); line(c, mix(WHITE, p.water, 0.5), 1.6, [x, y], [x + 12 + (i % 4) * 7, y]); }
    c.globalAlpha = 1;
  },
};
