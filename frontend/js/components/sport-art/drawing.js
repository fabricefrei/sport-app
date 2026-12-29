// What everything in the picture on Training is drawn with: points and lines. No sport is known here.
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

// How far two colours stand apart, 1 to 21, as WCAG counts it.
const light = (hex) => parts(hex).reduce((sum, v, i) => { const u = v / 255; return sum + [0.2126, 0.7152, 0.0722][i] * (u <= 0.04045 ? u / 12.92 : ((u + 0.055) / 1.055) ** 2.4); }, 0);
const apart = (a, b) => { const [x, y] = [light(a), light(b)]; return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
// The colour, only as much deeper as it takes to stand `ratio` apart from a light ground. It keeps its hue and how
// colourful it is (mixed with black, coral and pink turned to mud), but never glaring: coral became the red of an error.
export function clearOn(ground, colour, ratio) {
  const rgb = parts(colour).map((v) => v / 255); const [high, low] = [Math.max(...rgb), Math.min(...rgb)];
  const middle = (high + low) / 2; const wide = Math.min(middle, 1 - middle) || 1; // lightness and the room for colour in it, as in HSL
  if (apart(colour, ground) >= ratio) return colour;
  const calm = Math.min(1, (0.78 * wide) / ((high - low) / 2 || 1));
  const at = (l) => `#${rgb.map((v) => Math.round((l + ((v - middle) / wide) * calm * Math.min(l, 1 - l)) * 255).toString(16).padStart(2, '0')).join('')}`;
  let l = middle; while (l > 0.02 && apart(at(l), ground) < ratio) l -= 0.01;
  return at(l);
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

// The same line with every turn rounded: each point is the soft average of its neighbours within about `by`, the ends stay.
// The points of the line have to be equally far from each other.
export function rounder(line, by) {
  const last = line.length - 1; const step = Math.hypot(line[1][0] - line[0][0], line[1][1] - line[0][1]) || 1;
  const reach = Math.min(last, Math.ceil((by * 2.6) / step)); if (!reach) return line;
  const weights = Array.from({ length: reach + 1 }, (_, j) => Math.exp(-0.5 * ((j * step) / by) ** 2));
  // Beyond an end the line goes on as its own mirror image, turned around the end.
  const at = (i) => (i < 0 ? mid(line[-i], line[0], 2) : i > last ? mid(line[2 * last - i], line[last], 2) : line[i]);
  return line.map((q, i) => {
    let [x, y, sum] = [q[0], q[1], 1];
    for (let j = 1; j <= reach; j += 1) {
      const [a, b] = [at(i - j), at(i + j)]; const v = weights[j];
      x += v * (a[0] + b[0]); y += v * (a[1] + b[1]); sum += 2 * v;
    }
    return [x / sum, y / sum];
  });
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
// Everything a round brush covers on its way along a line, `width(i)` = its radius at point i: round on the outside of every
// turn, however sharp, and without a notch on the inside. Added to the path, all parts the same way round.
export function covered(c, line, width) {
  for (let i = 0; i < line.length - 1; i += 1) {
    const [[x0, y0], [x1, y1]] = [line[i], line[i + 1]]; const [r0, r1] = [width(i), width(i + 1)];
    const d = Math.hypot(x1 - x0, y1 - y0) || 1; const [nx, ny] = [(y0 - y1) / d, (x1 - x0) / d];
    c.moveTo(x0 + r0, y0); c.arc(x0, y0, r0, 0, TAU);
    c.moveTo(x0 - nx * r0, y0 - ny * r0); c.lineTo(x1 - nx * r1, y1 - ny * r1); c.lineTo(x1 + nx * r1, y1 + ny * r1); c.lineTo(x0 + nx * r0, y0 + ny * r0); c.closePath();
  }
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
