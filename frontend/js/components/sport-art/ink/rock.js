// The rock to climb on: large blocks with edges, a little overhanging, passing slowly downwards.
import { coarse } from '../brush.js';
import { flat, noise } from '../drawing.js';
import { HIP, RISE, ROCK } from '../mountain.js';

const OVERHANG = -0.2;
export function overhanging(s, draw) {
  const { c } = s; const [x, y] = [s.x + ROCK * s.k, s.ground - HIP * s.k];
  c.save(); c.translate(x, y); c.rotate(OVERHANG); c.translate(-x, -y); draw(); c.restore();
}
// `rounds` = how many rounds of the movement (mountain.js) have been climbed.
export function rock(s, rounds, { pale, grey, deep }) {
  const { c, k, colours } = s; const at = ([x, y]) => [s.x + x * k, s.ground + y * k]; const gone = rounds * RISE;
  const block = 1.5 * RISE;
  const first = Math.floor((gone - 150) / block); const last = Math.ceil((gone + 170) / block);
  // Every block has its own height and tilt: it stands out at the top and runs back below.
  const blocks = new Map();
  for (let n = first - 1; n <= last; n += 1) {
    const q = (i) => noise(n * 4.7 + i * 13.1); const y = gone - HIP - (n + 0.7 * (q(1) - 0.5)) * block; const x = ROCK - 0.5 + 2 * q(2);
    blocks.set(n, { top: [x, y], low: [x + 1 + 5 * q(3), y + block * (0.3 + 0.3 * q(4))], wide: 30 + 62 * q(5), drop: 34 * q(6) - 6, turn: 14 + 30 * q(8), q });
  }
  const outline = []; for (let n = last; n >= first; n -= 1) outline.push(blocks.get(n).top, blocks.get(n).low);
  const shape = () => flat(c, [...outline, [330, outline.at(-1)[1]], [330, outline[0][1]]].map(at));
  c.save(); c.globalCompositeOperation = 'destination-out'; shape(); c.fill(); c.restore(); // it hides circle and hills
  c.save(); shape(); c.clip();
  const [x0] = at([ROCK, 0]); const wash = c.createLinearGradient(x0, 0, x0 + 135, 0); const strong = colours.dark ? 0.46 : 0.54;
  for (const [u, v] of [[0, 1], [0.12, 0.62], [0.5, 0.34], [1, 0.16]]) wash.addColorStop(u, colours.partner + Math.round(v * strong * 255).toString(16).padStart(2, '0'));
  c.fillStyle = wash; c.fillRect(x0 - 30, -200, 400, 700); c.fillStyle = colours.partner;
  const plane = (alpha, ...points) => { c.globalAlpha = alpha; flat(c, points.map(at)); c.fill(); };
  for (let n = first; n <= last; n += 1) { // the sides in the shade
    const { top: [x, y], low, wide, drop, turn } = blocks.get(n); const [bx, by] = blocks.get(n - 1).top;
    plane(colours.dark ? 0.2 : 0.24, [x, y], [x + wide, y + drop], [x + wide * 0.7, y + drop + turn], low);
    plane(0.13, [x + wide, y + drop], [x + wide + 60, y + drop * 0.3], [x + wide + 40, y + drop + turn + 20], [bx + wide * 0.7, by + 4]);
  }
  c.restore();
  for (let n = first; n <= last; n += 1) { // the edges with a dry brush
    const { top, low, wide, drop, turn, q } = blocks.get(n); const [x, y] = top; const seed = (i, all) => Math.abs(n * i) % all;
    coarse(s, [top, [x + wide * 0.45, y + drop * 0.5], [x + wide, y + drop], [x + wide * 0.86, y + drop + turn * 0.6]], (u) => 1.5 * (1 - u) + 0.25, q(9) > 0.5 ? grey : pale, 1, { wet: 0.12, dry: 0.9, hairs: 7, seed: seed(3, 89), soft: 0 });
    if (q(7) > 0.35) coarse(s, [[x + wide + 14, y + 2], [x + wide + 30, y + 13], [x + wide + 36, y + 34]], (u) => 1.4 * Math.sin(u * Math.PI) + 0.2, pale, 1, { wet: 0.1, dry: 0.9, hairs: 6, seed: seed(5, 83), soft: 0 });
    coarse(s, [top, [x + 0.6, (y + low[1]) / 2], low, blocks.get(n - 1).top], (u) => 1.7 - 0.9 * u, deep, 1, { wet: 0.45, dry: 1.3, hairs: 9, seed: seed(7, 97), soft: 0 });
  }
}
