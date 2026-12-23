// Picture "Flock" (the owner's pick 10 of 2026-12-23): a flock flies in and takes the shape of the person for a while;
// one bird in nine keeps circling beside them. The birds are kept in s.clock, so a new copy of the page goes on with them.
import { ease, mid } from './poses.js';
import { around, chains, curve, gear, groundLine, lengthOf, mix, noise } from './drawing.js';

const BIRDS = 420;
// Which share of the birds makes which part, and how far they sit beside its line (u from the body outwards).
const SHARES = { legs: [0.25, 0.22], spine: 0.25, arms: [0.12, 0.1], head: 0.1 };
const wide = { leg: (u) => 5.6 - 3.8 * u, arm: (u) => 3 - 1.2 * u, spine: () => 6.6 };

// Points in even steps along a line, so that the birds spread evenly.
function even(points, n) {
  const step = lengthOf(points) / n; const out = [points[0]]; let left = step;
  for (let i = 1; i < points.length; i += 1) {
    let a = points[i - 1]; const b = points[i]; let d = Math.hypot(b[0] - a[0], b[1] - a[1]);
    while (d >= left && out.length < n) { a = mid(a, b, left / d); out.push(a); d -= left; left = step; }
    left -= d;
  }
  out.push(points[points.length - 1]);
  return out;
}

export function draw(s, J) {
  const { c, W, x, ground, k, time, clock, colours: p } = s;
  const { legs, arms, spine, head } = chains(J);
  if (!clock.birds) {
    clock.birds = Array.from({ length: BIRDS }, (_, i) => ({ x: noise(i * 1.3) * W * 1.3 - W * 0.5, y: noise(i * 2.7) * 90 - 10, vx: 60, vy: 0 }));
    clock.flown = time;
  }
  const dt = Math.min(0.05, Math.max(0, time - clock.flown)); clock.flown = time;

  groundLine(s, mix(p.accent, p.paper, p.dark ? 0.4 : 0.3));
  c.globalAlpha = ease(time - 1); // the bike or the bar appears once they are there
  around(s, () => gear(s, J, mix(p.mobility, p.paper, p.dark ? 0.75 : 0.6), 1.5 / k));

  const line = (points, width, share) => [even(curve(points, 6), 16), width, share];
  const bodyParts = [
    line(legs[0], wide.leg, SHARES.legs[0]), line(legs[1], wide.leg, SHARES.legs[1]), line(spine, wide.spine, SHARES.spine),
    line(arms[0], wide.arm, SHARES.arms[0]), line(arms[1], wide.arm, SHARES.arms[1]), [null, null, SHARES.head],
  ];
  const wings = [new Path2D(), new Path2D(), new Path2D()];
  let i = 0;
  for (const [points, width, share] of bodyParts) {
    for (let n = Math.round(BIRDS * share); n > 0 && i < BIRDS; n -= 1, i += 1) {
      const place = noise(i * 5.3 + 0.1); const stray = i % 9 === 0; let to;
      if (stray) {
        to = [x - 122 + Math.sin(time * 0.5 + place * 40) * (40 + 55 * noise(i * 2.3)), 62 + Math.cos(time * 0.8 + place * 90) * (12 + 30 * noise(i * 6.1))];
      } else if (!points) {
        const r = Math.sqrt(place) * 7.2;
        to = [x + (head[0] + Math.cos(i * 2.4) * r) * k, ground + (head[1] + Math.sin(i * 2.4) * r) * k];
      } else {
        const at = place * (points.length - 1); const j = Math.min(points.length - 2, Math.floor(at));
        const [a, b] = [points[j], points[j + 1]]; const [px, py] = mid(a, b, at - j); const d = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
        const w = width(place) * (noise(i * 7.9) * 2 - 1);
        to = [x + (px - ((b[1] - a[1]) / d) * w) * k, ground + (py + ((b[0] - a[0]) / d) * w) * k];
      }
      const bird = clock.birds[i];
      fly(bird, to, dt, s.still ? null : { come: ease((time - noise(i * 9.1) * 0.9) / 1.3), flutter: Math.sin(time * 3 + i) * 1.1 });
      const size = 1.5 + 1.1 * noise(i * 3.7) + (stray ? 1 : 0);
      wing(wings[i % 7 === 0 ? 1 : i % 3 === 0 ? 2 : 0], bird, size, (noise(i * 4.3) - 0.5) * 1.5, Math.sin(time * (9 + 5 * place) + i * 2));
    }
  }
  const inks = p.dark ? [mix(p.accent, '#ffffff', 0.86), p.mobility, '#ffffff'] : [mix(p.accent, '#120d22', 0.75), p.mobility, p.accent];
  c.globalAlpha = 1; c.lineWidth = 1.05; c.lineCap = 'round'; c.lineJoin = 'round';
  wings.forEach((path, n) => { c.strokeStyle = inks[n]; c.stroke(path); });
}

// Pulled to its place like on a spring: weakly while the flock comes in, firmly once it is there. No way: sits there.
function fly(bird, [tx, ty], dt, way) {
  if (!way) { bird.x = tx; bird.y = ty; return; }
  const pull = 40 + 260 * way.come; const damp = 1.6 * Math.sqrt(pull); const h = dt / 2;
  for (let n = 0; n < 2; n += 1) {
    bird.vx += ((tx + way.flutter - bird.x) * pull - bird.vx * damp) * h;
    bird.vy += ((ty + way.flutter * 0.6 - bird.y) * pull - bird.vy * damp) * h;
    bird.x += bird.vx * h; bird.y += bird.vy * h;
  }
}

// One bird: two wings that beat, `beat` from -1 to 1.
function wing(path, { x, y }, r, tilt, beat) {
  const up = r * (0.62 + 0.5 * beat); const cos = Math.cos(tilt); const sin = Math.sin(tilt);
  const at = (a, b) => [x + a * cos + b * sin, y + a * sin - b * cos];
  path.moveTo(...at(-r, up));
  path.quadraticCurveTo(...at(-r * 0.35, up * 0.75), x, y);
  path.quadraticCurveTo(...at(r * 0.35, up * 0.75), ...at(r, up));
}
