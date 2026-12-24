// The winter places of the ink landscape. Snow is paper left free: a track, a slope, a frozen lake.
import { coarse } from '../brush.js';
import { clamp, mix, noise } from '../drawing.js';
import { snowOf } from '../mountain.js';
import { HIGH, WIDE, hills, ridge, sheet, slide } from './hills.js';
import { onSheet, pine } from './plants.js';

const partner = (colours) => colours.partner;
const near = ({ dark, accent, from, land = accent }) => (dark ? mix(land, from, 0.8) : land);

// White caps on the peaks: short strokes from the ridge down, close together at the top.
const caps = (limit) => (c, s, line) => {
  const white = snowOf(s.colours); const top = (x) => line(x) + 1.6; let run = []; c.fillStyle = white;
  for (let x = 0; x <= WIDE + 3; x += 3) {
    if (x <= WIDE && line(x) < limit) { run.push(x); continue; }
    if (run.length > 3) {
      c.beginPath(); run.forEach((z) => c.lineTo(z, top(z))); run.reverse().forEach((z) => c.lineTo(z, top(z) + (limit - line(z)) * 0.3)); c.closePath(); c.fill();
    }
    run = [];
  }
  for (let x = 2; x < WIDE; x += 4.6) {
    const y = line(x) + 2; const high = limit - line(x); if (high < 3) continue;
    const long = high * (0.35 + 0.75 * noise(x * 1.7)); const d = (Math.sign(line(x + 3) - line(x - 3)) || 1) * (0.35 + 0.4 * noise(x));
    coarse(onSheet(c), [[x, y + 0.4], [x + d * long * 0.4, y + long * 0.55], [x + d * long, y + long]], (u) => 2.4 * (1 - u) + 0.2, white, 1, { wet: 0.35, dry: 1, hairs: 5, seed: Math.round(x), soft: 1 });
  }
};
const TREES = [[16, 26], [33, 38], [52, 28], [120, 22], [136, 32], [205, 24], [222, 36], [240, 27], [330, 22], [396, 34], [414, 25], [480, 20], [540, 30], [558, 40], [578, 26], [660, 32], [676, 24]];
const forest = (list) => (c, s, line) => {
  const { dark, accent, land = accent, from, paper } = s.colours; const colour = dark ? mix(land, from, 0.62) : mix(land, paper, 0.8);
  for (const [x, high] of list) pine(onSheet(c), x, line(x) + 4, high, colour, x, snowOf(s.colours));
};

// The snow in front: a light ground with a soft edge and a few cool shadows, painted once.
const SOFT = ridge([[80, 150, 9], [250, 130, 13], [430, 170, 8], [620, 130, 12]], 0, 0.4, 1.4);
const field = (base, seed) => hills((x) => base + SOFT(x), partner, 0, 0, seed, (c, s, line) => {
  const { dark, from, partner: colour } = s.colours; const white = snowOf(s.colours); const cool = dark ? mix(from, white, 0.35) : mix(colour, white, 0.3);
  c.fillStyle = white; c.beginPath(); c.moveTo(-4, HIGH + 4);
  for (let x = -4; x <= WIDE + 4; x += 4) c.lineTo(x, line(x));
  c.lineTo(WIDE + 4, HIGH + 4); c.fill();
  for (let i = 0; i < 26; i += 1) {
    const x = (i / 26) * WIDE + 14 * noise(i); const y = line(x) + 5 + 22 * noise(i * 3.7 + seed) ** 1.2; const long = 16 + 46 * noise(i * 2.3);
    coarse(onSheet(c), [[x, y], [x + long * 0.5, y - 1.4], [x + long, y + 0.6]], (u) => 1.5 * Math.sin(u * Math.PI) + 0.15, cool, 1, { wet: 0.2, dry: 1.1, hairs: 5, seed: i, soft: 1 });
  }
});

// Flakes, large and near or small and far; on the move they come from ahead.
function flakes(s, way, many = 34) {
  const { c } = s; const wide = s.W + 30; const high = s.H + 16; const wrap = (v, all) => ((v % all) + all) % all;
  c.fillStyle = s.colours.dark ? mix('#ffffff', s.colours.from, 0.8) : '#ffffff';
  for (let i = 0; i < many; i += 1) {
    const close = 0.4 + 0.6 * noise(i * 3.3); c.globalAlpha = 0.45 + 0.5 * close;
    const x = wrap(noise(i * 5.9) * wide - way * close * 0.8 + 7 * Math.sin(s.time * 0.6 + i), wide) - 15; const y = wrap(noise(i * 7.7) * high + s.time * (9 + 9 * close), high) - 8;
    c.beginPath(); c.arc(x, y, 0.5 + 1.5 * close * close, 0, 7); c.fill();
  }
  c.globalAlpha = 1;
}

const PEAKS = ridge([[50, 105, 62], [130, 90, 84], [214, 84, 54], [300, 110, 78], [390, 84, 48], [470, 100, 88], [560, 82, 58], [650, 96, 74]], 122, 1.3, 1);
const mountains = hills(PEAKS, partner, 0.62, 54, 3, caps(84));
const wood = hills(ridge([[90, 150, 18], [260, 140, 24], [450, 160, 16], [630, 130, 22]], 140, 0.8), near, 0.4, 26, 11, forest(TREES));
const ground = field(150, 5);

export function track(s, { way, drift, grey, person }) {
  slide(s, mountains(s), 60 + drift * 0.5 + way * 0.2); slide(s, wood(s), drift + way * 0.8); slide(s, ground(s), way * 1.8);
  const left = -s.x / s.k - 6; const tone = mix(grey, snowOf(s.colours), 0.6);
  for (const [y, seed] of [[3, 4], [9.5, 8]]) coarse(s, [[left, y], [left / 2, y + 0.4], [0, y], [130, y + 0.4]], () => 1, tone, 1, { wet: 0.5, dry: 1.6, hairs: 4, seed, soft: 1 });
  person(); flakes(s, way);
}

export const TILT = 0.23; // how steep the slope is
const hillside = field(151, 9);
const firs = [[40, 6, 42], [70, 5, 57], [290, 7, 38]].map(([at, off, high]) => [at, off, sheet(80, 80, (c, s) => {
  const { dark, accent, land = accent, from, paper } = s.colours; pine(onSheet(c), 40, 76, high, dark ? mix(land, from, 0.5) : mix(land, paper, 0.58), at, snowOf(s.colours));
})]);
export const onSlope = (s, draw) => { const { c } = s; c.save(); c.translate(s.x, s.ground); c.rotate(TILT); c.translate(-s.x, -s.ground); draw(); c.restore(); };
export function slope(s, { way, drift, grey, person }) {
  const { c, k } = s; slide(s, mountains(s), 60 + drift * 0.5 + way * 0.25);
  for (const [at, off, fir] of firs) { // they stand upright on the slope
    const x = ((((at - way * 1.1 + 260) % 460) + 460) % 460) - 260; c.drawImage(fir(s), s.x + x * k - 40, s.ground + (Math.tan(TILT) * x - off + 4) * k - 76, 80, 80);
  }
  onSlope(s, () => {
    slide(s, hillside(s), way * 2.4, 90); c.fillStyle = snowOf(s.colours); c.fillRect(-120, HIGH - 1, s.W + 240, 200);
    const left = -s.x / s.k - 70; const trace = mix(grey, snowOf(s.colours), 0.55);
    coarse(s, [[left, 2.2], [left * 0.6, 3], [left * 0.3, 1.8], [0, 1.6]], (u) => 0.6 + 1.2 * u, trace, 1, { wet: 0.3, dry: 1.5, hairs: 6, seed: 3, soft: 1 });
    person();
  });
  flakes(s, way * 1.6, 40);
}

const SHORE = 113; // where the ice begins
const shore = hills(ridge([[70, 130, 30], [210, 110, 20], [350, 150, 36], [520, 130, 24], [650, 110, 30]], 112, 0.8), partner, 0.6, 26, 3, forest(TREES.map(([x, high]) => [x, high * 0.62])));
export function ice(s, { way, drift, pale, grey, person, mirrored }) {
  const { c, W, H } = s; const at = 60 + drift * 0.5 + way * 0.3; const white = snowOf(s.colours); const edge = SHORE - s.ground; const left = -s.x / s.k - 6;
  slide(s, shore(s), at);
  const face = c.createLinearGradient(0, SHORE, 0, H); const [strong, weak] = s.colours.dark ? ['bf', '4d'] : ['f2', '8c'];
  face.addColorStop(0, white + strong); face.addColorStop(1, white + weak); c.fillStyle = face; c.fillRect(0, SHORE, W, H - SHORE);
  c.save(); c.beginPath(); c.rect(0, SHORE, W, H); c.clip(); c.globalAlpha = 0.22; c.translate(0, SHORE * 2); c.scale(1, -1); slide(s, shore(s), at); c.restore();
  coarse(s, [[left, edge], [left * 0.4, edge - 1], [20, edge + 0.5], [130, edge]], () => 1.6, white, 1, { wet: 0.7, dry: 1.6, hairs: 5, seed: 2, soft: 1 }); // snow on the shore
  for (let i = 0; i < 15; i += 1) { // scratches
    const q = i / 14; const y = -32 + 48 * q ** 1.3; const x = ((((noise(i * 4.7) * 560 - way * (0.7 + 1.3 * q)) % 560) + 560) % 560) - 330;
    const long = (30 + 80 * noise(i * 2.9)) * (0.5 + 0.8 * q); const bow = (noise(i * 6.1) - 0.5) * 7; c.globalAlpha = clamp((x + 330) / 30) * clamp((230 - x) / 30) * 0.75;
    coarse(s, [[x, y], [x + long * 0.5, y + bow], [x + long, y + bow * 0.4]], (u) => (0.35 + 0.6 * q) * Math.sin(u * Math.PI) + 0.12, i % 2 ? pale : grey, 1, { wet: 0.3, dry: 1.2, hairs: 3, seed: i * 5, soft: 1, steps: 20 });
  }
  c.save(); c.globalAlpha = s.colours.dark ? 0.2 : 0.14; c.translate(0, s.ground * 2 + 1); c.scale(1, -1); mirrored(); c.restore(); c.globalAlpha = 1;
  person(); flakes(s, way, 26);
}
