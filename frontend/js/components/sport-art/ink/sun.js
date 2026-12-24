// The sun over the ink landscape, by night the moon: a round wash of light that dissolves in the mist over the hills. Never
// a ring around the person, and never in the bird's colour: that looked like a menstrual cycle (the owner, 2026-12-24).
import { TAU, mix, noise } from '../drawing.js';
import { sheet } from './hills.js';

const R = 42; const SIZE = 2 * R + 8; const MIDDLE = SIZE / 2;

const light = sheet(SIZE, SIZE, (c, { colours: { dark, from } }) => {
  c.translate(MIDDLE, MIDDLE); c.fillStyle = dark ? mix('#ffffff', from, 0.38) : '#ffffff'; c.beginPath();
  for (let i = 0; i < 120; i += 1) { const a = (i / 120) * TAU; const r = R * (1 + 0.006 * Math.sin(a * 3 + 1) + 0.005 * Math.sin(a * 8)); c.lineTo(Math.cos(a) * r, Math.sin(a) * r); }
  c.fill();
  // The mist: level dry strokes, stronger and closer to each other further down.
  Object.assign(c, { globalCompositeOperation: 'destination-out', lineCap: 'round' });
  for (let i = 0; i < 24; i += 1) {
    const u = i / 23; const y = R * (1.25 * u - 0.2); const long = R * (0.5 + 1.1 * noise(i * 2.7)) * (0.5 + u); const x = R * 1.5 * (noise(i * 5.1) - 0.5);
    c.globalAlpha = 0.3 + 0.6 * u; c.lineWidth = 0.6 + 2.4 * u; c.beginPath(); c.moveTo(x - long / 2, y); c.quadraticCurveTo(x, y - 1.2, x + long / 2, y + 0.6); c.stroke();
  }
  const fade = c.createLinearGradient(0, -R, 0, R); for (const [at, gone] of [[0, 0], [0.45, 0.1], [0.75, 0.5], [1, 1]]) fade.addColorStop(at, `rgba(0,0,0,${gone})`);
  c.globalAlpha = 1; c.fillStyle = fade; c.fillRect(-MIDDLE, -MIDDLE, SIZE, SIZE);
});

// `x` = how far beside the person.
export function sun(s, x) {
  const { c } = s; c.save(); c.globalAlpha = 0.78; c.drawImage(light(s), s.x + x - MIDDLE, 57 - MIDDLE, SIZE, SIZE); c.restore();
}
