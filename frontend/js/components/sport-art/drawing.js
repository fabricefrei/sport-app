// What the pictures on Training share: curves, the joints of a pose as a few chains, and the things around the person
// (bike, barbell, boat …) as thin lines. `s` is the scene sport-art.js hands to a picture: { c, W, H, x, ground, k,
// colours, sport, info, time, phase, way }.
import { CRANK, TAU, WHEEL, footPoint, from, mid, rad } from './poses.js';

// The same number between 0 and 1 for the same n: chance that stays the same in every picture.
export const noise = (n) => { const x = Math.sin(n * 127.1 + 311.7) * 43758.5453; return x - Math.floor(x); };

const parts = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
export function mix(a, b, share) {
  const [x, y] = [parts(a), parts(b)];
  return `#${x.map((v, i) => Math.round(v * share + y[i] * (1 - share)).toString(16).padStart(2, '0')).join('')}`;
}

// A path straight from point to point, and one that rounds every corner.
export const poly = (c, points) => points.forEach(([x, y], i) => (i ? c.lineTo(x, y) : c.moveTo(x, y)));
export function rounded(c, points, closed = false) {
  const n = points.length;
  if (closed) {
    c.moveTo(...mid(points[n - 1], points[0], 0.5));
    points.forEach((p, i) => c.quadraticCurveTo(...p, ...mid(p, points[(i + 1) % n], 0.5)));
    c.closePath();
    return;
  }
  c.moveTo(...points[0]);
  for (let i = 1; i < n - 1; i += 1) c.quadraticCurveTo(...points[i], ...mid(points[i], points[i + 1], 0.5));
  c.lineTo(...points[n - 1]);
}

// A soft curve through all points (Catmull-Rom), `steps` points for each piece.
export function curve(points, steps = 6) {
  const out = [];
  for (let i = 0; i < points.length - 1; i += 1) {
    const [a, b, c, d] = [points[Math.max(0, i - 1)], points[i], points[i + 1], points[Math.min(points.length - 1, i + 2)]];
    for (let j = 0; j < steps; j += 1) {
      const t = j / steps;
      out.push([0, 1].map((k) => 0.5 * (2 * b[k] + (c[k] - a[k]) * t + (2 * a[k] - 5 * b[k] + 4 * c[k] - d[k]) * t * t
        + (3 * b[k] - a[k] - 3 * c[k] + d[k]) * t ** 3)));
    }
  }
  out.push(points[points.length - 1]);
  return out;
}

// The line beside a line: `width(u)` away from it, u from 0 at its start to 1 at its end.
export function beside(points, width) {
  const last = points.length - 1;
  return points.map(([x, y], i) => {
    const a = points[Math.max(0, i - 1)]; const b = points[Math.min(last, i + 1)];
    const d = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1; const w = width(i / last, i);
    return [x - ((b[1] - a[1]) / d) * w, y + ((b[0] - a[0]) / d) * w];
  });
}

export function lengthOf(points) {
  let n = 0;
  for (let i = 1; i < points.length; i += 1) n += Math.hypot(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1]);
  return n;
}

// The pose as chains of joints: two legs from the hip to the toes, two arms from the shoulder to the hand, the spine.
export function chains(J) {
  if (J.front) {
    const top = [J.chest[0], J.chest[1] + 1];
    const leg = (l, side) => [J.hip, l.k, l.a, [l.a[0] + side * 7, l.a[1] + 3.4]];
    return {
      legs: [leg(J.R, 1), leg(J.L, -1)], arms: [[top, J.R.s, J.R.e, J.R.w], [top, J.L.s, J.L.e, J.L.w]],
      spine: [J.hip, mid(J.hip, top, 0.5), top], head: [J.head[0], J.head[1] - 1],
    };
  }
  const bow = J.lying ? 6 : J.bike !== undefined ? 3.6 : J.boat ? 2.4 + J.lean * 0.05 : J.swapLegs ? -1.4 : 0.6;
  const along = rad(180 - J.lean);
  const back = (u, x) => {
    const [px, py] = mid(J.hip, J.neck, u); const b = x - bow * 4 * Math.max(0, u * (1.1 - u));
    return [px - Math.cos(along) * b, py + Math.sin(along) * b];
  };
  const toe = (l) => l.toe ?? (J.swim ? from(l.a, 90 - (Math.atan2(l.a[1] - l.k[1], l.a[0] - l.k[0]) * 180) / Math.PI, 8) : footPoint(l.a, l.p, 9, 3.6));
  const leg = (l) => [J.hip, l.k, l.a, toe(l)];
  const [near, far] = J.swapLegs ? [J.F, J.N] : [J.N, J.F];
  return {
    legs: [leg(near), leg(far)], arms: [[J.neck, J.N.e, J.N.w], [J.neck, J.F.e, J.F.w]],
    spine: [J.hip, back(0.35, -1), back(0.7, 0), J.neck], head: J.head,
  };
}

// Draws in the person's own units: 0, 0 is the ground below them.
export function around(s, draw) {
  s.c.save();
  s.c.translate(s.x, s.ground);
  s.c.scale(s.k, s.k);
  draw(s.c);
  s.c.restore();
}

// What the sport needs, in one colour.
export function gear(s, J, colour, width) {
  const { c } = s;
  const line = (...points) => { c.beginPath(); poly(c, points); c.stroke(); };
  const ring = ([x, y], r) => { c.beginPath(); c.arc(x, y, r, 0, TAU); c.stroke(); };
  c.strokeStyle = colour; c.lineWidth = width; c.lineCap = 'round'; c.lineJoin = 'round';
  if (J.bike !== undefined) {
    const spin = (s.way / WHEEL) * 0.9;
    for (const x of [-33, 34]) { ring([x, -21], 19.6); line([x, -21], [x + Math.cos(spin) * 19, -21 + Math.sin(spin) * 19]); }
    line([-33, -21], CRANK, [21.5, -54], [-14.5, -54], [-33, -21]);
    line(CRANK, [-17, -62]); line([34, -21], [20.5, -60], [30, -61.5]); line([-23, -63], [-10, -62.5]); line(J.F.pedal, J.N.pedal);
  }
  if (J.bar) {
    const [x, y] = J.bar;
    line([x - 60, y], [x + 60, y]);
    for (const [d, h] of [[44, 17], [51, 11]]) for (const q of [-d, d]) line([x + q, y - h], [x + q, y + h]);
  }
  if (J.plate) { ring(J.plate, 17); ring(J.plate, 3); }
  if (J.bench) { line([-46, -20], [24, -20]); line([-36, -20], [-36, 0]); line([14, -20], [14, 0]); }
  if (J.rig !== undefined) line([-46, 0], [-46, J.rig], [46, J.rig], [46, 0]);
  for (const l of J.front || J.lying ? [] : [J.F, J.N]) {
    if (l.pole) line(mid(l.pole, l.w, 1.08), l.pole);
    if (l.ski !== undefined) {
      c.save(); c.translate(...footPoint(l.a, l.p, 5, 5.2)); c.rotate(rad(l.ski));
      c.beginPath(); c.moveTo(-32, 0); c.lineTo(31, 0); c.quadraticCurveTo(37, 0, 40, -4.6); c.stroke();
      c.restore();
    }
  }
  if (J.rope !== undefined) {
    const turn = Math.cos(J.rope * TAU); const y = J.L.w[1] - turn * (turn > 0 ? 118 : 82);
    c.beginPath(); c.moveTo(...J.L.w); c.bezierCurveTo(J.L.w[0] - 22, y, J.R.w[0] + 22, y, ...J.R.w); c.stroke();
  }
  if (J.pack) {
    c.save(); c.translate(...mid(J.hip, J.neck, 0.6)); c.rotate(rad(J.lean)); c.beginPath();
    rounded(c, [[-8, -14], [-14, -17.4], [-20, -13], [-21, 0], [-19, 11], [-12, 13], [-7, 11]]); c.stroke(); c.restore();
  }
  if (J.boat) {
    c.beginPath(); c.moveTo(-84, -4); c.lineTo(100, -4); c.quadraticCurveTo(50, 5, 0, 5); c.quadraticCurveTo(-54, 5, -84, -4); c.stroke();
    const { w, wet } = J.boat; line(w, [10, -18], [10 + (10 - w[0]) * 1.25, wet ? 5 : -7]);
  }
  if (J.lying) { // the hammock between its two posts
    for (const q of [-1, 1]) { line([q * 78, 1], [q * 78, -62]); line([q * 76, -56], [q * 50, -36]); }
    c.beginPath(); c.moveTo(-52, -37); c.quadraticCurveTo(0, 8, 52, -37); c.stroke();
  }
  if (s.info.mat) line([-60, 1.4], [56, 1.4]);
}

// The ground as one thin line: waves on water, hills that roll by when the sport moves, else flat.
export function groundLine(s, colour) {
  const { c, W, x, ground, info } = s; const points = [];
  for (let i = -10; i <= W + 10; i += 8) {
    const away = Math.min(1, Math.abs(i - x) / 90) - 0.5; const at = i + s.way * 0.5;
    const up = info.water ? -Math.sin(i / 14 + s.time * 2.2) * 2
      : info.speed ? Math.max(0, away) * 30 * (0.5 + 0.5 * Math.sin(at / 34)) * (0.6 + 0.4 * Math.sin(at / 83)) : 0;
    points.push([i, ground + 2 - up]);
  }
  c.strokeStyle = colour; c.lineWidth = 1; c.lineCap = 'round';
  c.beginPath(); rounded(c, points); c.stroke();
}
