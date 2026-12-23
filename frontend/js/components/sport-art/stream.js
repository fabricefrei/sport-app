// Picture "Stream" (the owner's pick 8 of 2026-12-23): fine lines blow in along the ground, gather to a person and
// stream on out of the hands. Seen from the front they come and go on both sides.
import { TAU, ease } from './poses.js';
import { around, beside, chains, curve, gear, lengthOf, mix, noise, poly } from './drawing.js';

const LINES = 34;
const LEG = [6.6, 4.4, 2.2, 1.4]; const SPINE = [6, 5.6, 7, 4]; // how wide the bundle is at each joint
const ARM = [3, 2.4, 1]; const FRONT_ARM = [2.2, 3, 2.4, 1];

export function draw(s, J) {
  const { c, W, x, ground, k, time, colours: p } = s;
  const { legs, arms, spine, head } = chains(J);
  const put = ([a, b]) => [x + a * k, ground + b * k];
  const spread = (points, widths, q) => beside(points, (u, i) => widths[i] * q);
  const wind = s.info.speed ? Math.sign(s.info.speed) : 0.4;
  const grown = Math.min(1, time / 1.8); // the lines draw themselves in at the start

  around(s, () => gear(s, J, mix(p.accent, p.paper, p.dark ? 0.7 : 0.6), 1.5 / k));
  const colour = c.createLinearGradient(0, 0, W, 0);
  colour.addColorStop(0.05, p.endurance); colour.addColorStop(0.55, p.accent); colour.addColorStop(0.98, p.mobility);
  c.strokeStyle = colour; c.lineCap = 'round'; c.lineJoin = 'round';

  for (let i = 0; i < LINES; i += 1) {
    const q = ((i >> 1) / (LINES / 2 - 1)) * 2 - 1; const side = i % 2; // its place in the bundle, -1 to 1
    const wave = (z) => Math.sin(z / 38 - time * 2.2 * wind + i * 0.45) * 2.4 + Math.sin(z / 90 - time * 1.1 * wind + i * 0.2) * 3.4;
    const body = [
      ...spread(legs[side], LEG, -q).reverse(), ...spread(spine, SPINE, q).slice(1, -1),
      ...spread(arms[J.front ? 1 - side : side], J.front ? FRONT_ARM : ARM, q),
    ].map(put);
    const [foot, hand] = [body[0], body[body.length - 1]];
    const fromLeft = !J.front || side === 1; const enter = fromLeft ? -12 : W + 12; const leave = fromLeft ? W + 14 : -14;
    const before = [0, 0.3, 0.6, 0.85].map((u) => {
      const z = enter + (foot[0] - enter) * u;
      return [z, ground + 7 + q * 9 * (1 - u) + wave(z) * (1 - u) * 0.8 - (ground + 7 - foot[1]) * u ** 3];
    });
    const height = Math.max(80, hand[1] - 6) + q * 24; // below the length of the session, which stands at the top right
    const after = [0.18, 0.42, 0.7, 1].map((u) => {
      const z = hand[0] + (leave - hand[0]) * u;
      return [z, hand[1] + (height - hand[1]) * ease(u) + wave(z) * u * 1.5];
    });
    const line = curve([...before, ...body, ...after], 5);
    if (grown < 1) { const length = lengthOf(line); c.setLineDash([length * ease(grown), length]); }
    c.globalAlpha = 0.4 + 0.5 * noise(i * 3.1); c.lineWidth = 0.6 + 0.9 * noise(i * 1.9);
    c.beginPath(); poly(c, line); c.stroke();
  }
  c.setLineDash([]);

  // The head: a few loops of the same line.
  const [hx, hy] = put(head); c.globalAlpha = 0.75 * grown; c.lineWidth = 0.9;
  for (let i = 0; i < 8; i += 1) {
    const loop = [];
    for (let a = 0; a <= 26; a += 1) {
      const z = (a / 24) * TAU + i; const r = (2.2 + i * 0.95) * k * (1 + 0.07 * Math.sin(z * 2 + time * 2 + i));
      loop.push([hx + Math.cos(z) * r * 0.9, hy + Math.sin(z) * r * 1.08]);
    }
    c.beginPath(); poly(c, loop); c.stroke();
  }
  c.globalAlpha = 1;
}
