// Picture "Circle and strokes" (the owner's pick 11 of 2026-12-23): a circle in one pull of the brush, as in Zen
// painting, a person of a few strokes in it, and a small stamp with a bird.
import { TAU, ease, mid, rad } from './poses.js';
import { around, beside, chains, curve, gear, mix, noise, rounded } from './drawing.js';

export const FPS = 12; // painted by hand: a few pictures a second are enough, and cheaper

// A brush stroke along a line: full at first, broken into single hairs towards the end.
function stroke(c, line, width, colour, { seed, dry, hairs, run, inner = width }) {
  const a = beside(line, width); const b = beside(line, (u) => -inner(u));
  const n = line.length - 1; const full = Math.max(2, Math.round(n * (1 - dry)));
  c.fillStyle = colour; c.strokeStyle = colour; c.lineCap = 'round';
  c.beginPath(); rounded(c, [a[0], ...a.slice(0, full + 1), ...b.slice(0, full + 1).reverse(), b[0]], true); c.fill();
  const mean = a.reduce((sum, p, i) => sum + Math.hypot(p[0] - b[i][0], p[1] - b[i][1]), 0) / (n + 1);
  for (let j = 0; j < hairs; j += 1) {
    const across = 0.04 + (0.92 * j) / (hairs - 1); const start = Math.max(0, full - 3);
    const end = Math.round(start + (n - start) * (0.45 + 0.55 * noise(seed + j * 3.7))); const hair = [];
    for (let i = start; i <= end; i += 1) hair.push(mid(a[i], b[i], across));
    if (hair.length < 2) continue;
    if (end === n) hair.push(beyond(hair, run * 40 * noise(seed + j)));
    c.lineWidth = Math.max(0.5, (mean / hairs) * (0.7 + 0.9 * noise(seed * 2 + j)));
    c.beginPath(); rounded(c, hair); c.stroke();
  }
}

// The point `more` further than the end of a line.
function beyond(line, more) {
  const [a, z] = line.slice(-2); const d = Math.hypot(z[0] - a[0], z[1] - a[1]) || 1;
  return [z[0] + ((z[0] - a[0]) / d) * more, z[1] + ((z[1] - a[1]) / d) * more];
}

export function draw(s, J) {
  const { c, H, ground, k, time, colours: p } = s;
  const { legs, arms, spine, head } = chains(J);
  const beat = Math.floor(time * 5); // the dry ends change a little, as from one drawing to the next
  const ink = p.dark ? '#F2EDFF' : mix(p.accent, '#0d0a18', 0.16); const pale = mix(p.accent, p.paper, p.dark ? 0.55 : 0.34);

  around(s, () => {
    // The circle, always as large as the card allows, painted in one go at the start.
    const r = (H * 0.4) / k; const cx = J.lying ? -5 : J.hip[0] * 0.4 - 9; const cy = (H * 0.49 - ground) / k;
    const drawn = Math.max(0.02, ease(time / 1.5)); const circle = [];
    for (let i = 0; i <= 60; i += 1) {
      const a = rad(118 + (i / 60) * 322 * drawn);
      circle.push([cx + Math.cos(a) * r * (1.04 + 0.03 * Math.sin(a * 2)), cy + Math.sin(a) * r * 0.98]);
    }
    stroke(c, circle, (u) => (5.5 * (1 - u) ** 0.7 + 1.4 + Math.sin(u * 9) * 0.7) / k, mix(p.mobility, p.paper, p.dark ? 0.8 : 0.72),
      { seed: 2, dry: 0.6, hairs: 16, run: 0.4, inner: (u) => (5 * (1 - u) ** 0.8 + 1.2) / k });
    gear(s, J, p.dark ? mix(p.accent, '#ffffff', 0.7) : mix(p.accent, p.paper, 0.6), 1.8 / k);

    // The far leg pale, then spine and near leg in one stroke, both arms in one stroke, the head a dab.
    const press = (first, last) => (u) => first * (0.55 + 0.45 * Math.sin(Math.min(1, u * 2.4 + 0.35) * Math.PI * 0.5)) * (1 - u) + last * u;
    const sweep = (points, width, colour, seed, dry, hairs) => stroke(c, curve(points, 7), width, colour, { seed: seed + beat * 0.31, dry, hairs, run: 0.22 });
    const held = J.bike !== undefined || J.boat; // the feet stay on the pedals or the board: no swing beyond them
    const far = legs[1].slice(0, 3); const body = [...[...spine].reverse(), ...legs[0].slice(1, 3)];
    sweep(held ? legs[1] : [...far, beyond(far, 7)], press(6.4, 2.2), pale, 3, 0.5, 9);
    sweep([...body, beyond(body, held ? 1 : 9)], press(8.4, 2.4), ink, 11, 0.42, 12);
    const inner = J.front ? 2 : 1; // from hand to hand past the neck, not through the shoulders' joints
    const over = mid(spine[spine.length - 1], spine[spine.length - 2], 0.12);
    sweep([...arms[1].slice(inner).reverse(), over, ...arms[0].slice(inner)], (u) => 1.2 + 3.4 * Math.sin(u * Math.PI) ** 0.8, ink, 7, 0.36, 7);
    const dab = [];
    for (let i = 0; i < 12; i += 1) {
      const a = (i / 12) * TAU; const d = 7 + 1.2 * noise(i + beat * 0.3);
      dab.push([head[0] + Math.cos(a) * d * 0.92, head[1] + Math.sin(a) * d]);
    }
    c.fillStyle = ink; c.beginPath(); rounded(c, dab, true); c.fill();
  });
  stamp(c, 26, ground - 32, p.mobility, p.dark ? p.paper : '#ffffff');
}

const BIRD = new Path2D('M3.4 7.6Q8 4.6 11.2 9Q13.6 7.2 18.2 7.4Q15.6 10 14.6 13Q12.4 17.4 6 17Q9.6 14.6 8.6 11.4Q7 8.6 3.4 7.6Z');
function stamp(c, x, y, colour, bird) {
  c.save(); c.translate(x, y); c.rotate(-0.05);
  c.fillStyle = colour; c.beginPath(); c.roundRect(0, 0, 21, 21, 4); c.fill();
  c.fillStyle = bird; c.fill(BIRD); c.restore();
}
