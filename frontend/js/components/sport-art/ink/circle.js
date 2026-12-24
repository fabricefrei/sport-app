// The circle of the ink landscape. The brush wanders around it slowly; behind it the ink dries and disappears.
import { TAU, clamp, ease, noise, rad } from '../drawing.js';

const N = 220; const HAIRS = 34; const ROUND = 16; // seconds for once around
const LONG = 0.93 * N; const WET = Math.round(0.2 * N); // how far back there is ink at all, and how far it is still full

const width = (age) => 6.2 * (0.35 + 0.65 * ease(age * 16)) * (1 - 0.55 * age ** 1.3);
function on(s, i, out) {
  const a = (i / N) * TAU; const r = s.H * 0.405 * (1.03 + 0.028 * Math.sin(a * 2 + 0.6)) + out;
  return [s.x - 8 + Math.cos(a) * r * 1.05, s.H * 0.505 + Math.sin(a) * r * 0.97];
}
export function circle(s) {
  const { c, colours } = s; const tip = ((rad(200) + (s.time / ROUND) * TAU) / TAU) * N;
  c.save(); Object.assign(c, { strokeStyle: colours.partner, fillStyle: colours.partner, lineCap: 'round', globalAlpha: colours.dark ? 0.85 : 0.9 });
  for (let h = 0; h < HAIRS; h += 1) {
    const q = ((h + 0.5) / HAIRS - 0.38) * 2; const load = 0.3 + 0.75 * noise(4 + h * 3.7) ** 0.8; let down = false;
    c.lineWidth = 0.34 * (1 + 1.1 * noise(8 + h)); c.beginPath();
    for (let i = Math.ceil(tip - LONG); i <= tip; i += 1) {
      const place = ((i % N) + N) % N; const age = (tip - i) / LONG; const spent = clamp(age / load);
      const lifted = age > load || (spent > 0.3 && noise(4 + h * 9.1 + Math.floor(place / 3) * 1.3) < (spent - 0.3) * 0.95);
      if (lifted) { down = false; continue; }
      const p = on(s, i, q * width(age) * (1 + 0.12 * Math.sin((place / N) * TAU * 3 + 1)));
      if (down) c.lineTo(...p); else c.moveTo(...p);
      down = true;
    }
    c.stroke();
  }
  const side = (i, share) => on(s, tip - i, share * width(i / LONG) * (1 - i / WET) ** 0.35 * (i ? 1 : 0.4)); // the full ink right behind the brush
  c.beginPath();
  for (let i = 0; i <= WET; i += 1) c.lineTo(...side(i, 1.066));
  for (let i = WET; i >= 0; i -= 1) c.lineTo(...side(i, -0.654));
  c.fill(); c.restore();
}
