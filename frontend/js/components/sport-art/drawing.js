// What everything in the picture on Training is drawn with: points, lines and birds. No sport is known here.
export const TAU = Math.PI * 2;
export const rad = (d) => (d * Math.PI) / 180;
export const frac = (v) => v - Math.floor(v);
export const clamp = (v) => Math.max(0, Math.min(1, v));
export const ease = (u) => { const v = clamp(u); return v * v * (3 - 2 * v); };
export const mid = (a, b, u) => [a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u];
// The point `len` away in a direction: 0 is down, 90 the way the figure looks, 180 up.
export const from = ([x, y], deg, len) => [x + Math.sin(rad(deg)) * len, y + Math.cos(rad(deg)) * len];
// The point `more` beyond b, on the line from a to b.
export function beyond(a, b, more) {
  const d = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
  return [b[0] + ((b[0] - a[0]) / d) * more, b[1] + ((b[1] - a[1]) / d) * more];
}
export const longer = (line, more) => [...line, beyond(line[line.length - 2], line[line.length - 1], more)];

// The same number between 0 and 1 for the same n: chance that stays the same in every picture.
export const noise = (n) => { const x = Math.sin(n * 127.1 + 311.7) * 43758.5453; return x - Math.floor(x); };

const parts = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
export function mix(a, b, share) {
  const [x, y] = [parts(a), parts(b)];
  return `#${x.map((v, i) => Math.round(v * share + y[i] * (1 - share)).toString(16).padStart(2, '0')).join('')}`;
}

// ---- lines as lists of points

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

// The corners cut off, `times` times over.
export function soften(line, times) {
  let points = line;
  for (let r = 0; r < times; r += 1) {
    const next = [points[0]];
    for (let i = 0; i < points.length - 1; i += 1) next.push(mid(points[i], points[i + 1], 0.27), mid(points[i], points[i + 1], 0.73));
    next.push(points[points.length - 1]);
    points = next;
  }
  return points;
}

// The same line with n + 1 points, all equally far from the next.
export function even(line, n) {
  const at = [0];
  for (let i = 1; i < line.length; i += 1) at.push(at[i - 1] + Math.hypot(line[i][0] - line[i - 1][0], line[i][1] - line[i - 1][1]));
  const out = []; let j = 0;
  for (let i = 0; i <= n; i += 1) {
    const d = (at[at.length - 1] * i) / n;
    while (j < line.length - 2 && at[j + 1] < d) j += 1;
    out.push(mid(line[j], line[j + 1], Math.min(1, (d - at[j]) / (at[j + 1] - at[j] || 1))));
  }
  return out;
}

// The line beside a line: `width(u)` away from it, u from 0 at its start to 1 at its end.
export function beside(line, width) {
  const last = line.length - 1;
  return line.map(([x, y], i) => {
    const a = line[Math.max(0, i - 1)]; const b = line[Math.min(last, i + 1)];
    const d = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1; const w = width(i / last);
    return [x - ((b[1] - a[1]) / d) * w, y + ((b[0] - a[0]) / d) * w];
  });
}

// ---- on the canvas

export const straight = (c, ...points) => {
  c.beginPath(); points.forEach((q, i) => (i ? c.lineTo(q[0], q[1]) : c.moveTo(q[0], q[1]))); c.stroke();
};
export const disk = (c, [x, y], r) => { c.beginPath(); c.arc(x, y, r, 0, TAU); c.fill(); };
export const flat = (c, points) => { c.beginPath(); points.forEach((q, i) => (i ? c.lineTo(...q) : c.moveTo(...q))); c.closePath(); };
// Draws something fainter, or with a thicker line.
export const faint = (c, share, draw) => { const old = c.globalAlpha; c.globalAlpha = old * share; draw(); c.globalAlpha = old; };
export const thick = (c, times, draw) => { const old = c.lineWidth; c.lineWidth = old * times; draw(); c.lineWidth = old; };
export function rounded(c, points) {
  c.moveTo(...points[0]);
  for (let i = 1; i < points.length - 1; i += 1) c.quadraticCurveTo(...points[i], ...mid(points[i], points[i + 1], 0.5));
  c.lineTo(...points[points.length - 1]);
}
// A closed shape with every corner rounded, always the same way round, so that two of them never cut a hole.
export function blob(c, shape) {
  let area = 0;
  shape.forEach((p, i) => { const q = shape[(i + 1) % shape.length]; area += p[0] * q[1] - q[0] * p[1]; });
  const points = area < 0 ? [...shape].reverse() : shape;
  c.moveTo(...mid(points[points.length - 1], points[0], 0.5));
  points.forEach((p, i) => c.quadraticCurveTo(...p, ...mid(p, points[(i + 1) % points.length], 0.5)));
  c.closePath();
}

// A bird from above: `flap` from 0 (wings down) to 1 (spread), `lean` how far it lies in the curve; dx, dy its direction.
export function bird(c, x, y, r, dx, dy, flap, lean = 0) {
  const at = (a, b) => [x + dx * a * r - dy * b * r, y + dy * a * r + dx * b * r];
  const n = 0.5 + 0.55 * flap; const m = n * (1 - lean * 0.75); const tip = -0.2 - 0.5 * (1 - flap);
  c.moveTo(...at(0.62, 0));
  c.quadraticCurveTo(...at(0.42, 0.1), ...at(0.26, 0.13));
  c.quadraticCurveTo(...at(0.42, 0.55 * n), ...at(tip, 1.12 * n));
  c.quadraticCurveTo(...at(0.02, 0.5 * n), ...at(-0.1, 0.12));
  c.lineTo(...at(-0.78, 0.17)); c.lineTo(...at(-0.6, 0)); c.lineTo(...at(-0.78, -0.17)); c.lineTo(...at(-0.1, -0.12));
  c.quadraticCurveTo(...at(0.02, -0.5 * m), ...at(tip, -1.12 * m));
  c.quadraticCurveTo(...at(0.42, -0.55 * m), ...at(0.26, -0.13));
  c.quadraticCurveTo(...at(0.42, -0.1), ...at(0.62, 0));
}
export const wingbeat = (w) => 0.5 + 0.5 * Math.sin(w + 0.55 * Math.sin(w));
