// Hills of thinned ink. A range is painted once on a sheet of its own, which then slides past.
import { TAU, noise } from '../drawing.js';
import { newCanvas } from '../brush.js';

export const WIDE = 720; // so wide is a range, then it begins again
export const HIGH = 176;

// Painted anew only for other colours or another size.
export function sheet(wide, high, paint) {
  const kept = new Map(); // two at a time: the page's old and new copy can differ in size
  return (s) => {
    const key = `${s.scale} ${s.colours.dark} ${s.colours.accent} ${s.colours.partner} ${s.colours.from} ${s.colours.land}`;
    if (!kept.has(key)) {
      const scale = Math.min(2, s.scale); const canvas = newCanvas(); canvas.width = Math.round(wide * scale); canvas.height = Math.round(high * scale);
      const c = canvas.getContext('2d'); c.scale(scale, scale); paint(c, s);
      if (kept.size > 1) kept.delete(kept.keys().next().value);
      kept.set(key, canvas);
    }
    return kept.get(key);
  };
}
// Lays a sheet so that it has come `way` far to the left; `side` = how far beyond the picture it is needed.
export function slide(s, canvas, way, side = 0) {
  for (let x = -side - ((((way - side) % WIDE) + WIDE) % WIDE); x < s.W + side; x += WIDE) s.c.drawImage(canvas, x, 0, WIDE, HIGH);
}

// The line of a range from its peaks [x, half its width, height], as a function of x; it closes at WIDE.
export function ridge(peaks, base, wobble, sharp = 1.25) {
  return (x) => {
    let up = 0;
    for (const [at, wide, high] of peaks) for (const turn of [-WIDE, 0, WIDE]) {
      const d = Math.abs(x - at - turn) / wide; if (d < 1) up = Math.max(up, high * (1 - d) ** sharp * (1 + 0.1 * Math.sin(d * 9 + at)));
    }
    return base - up - wobble * (Math.sin((x / WIDE) * TAU * 7) + 0.6 * Math.sin((x / WIDE) * TAU * 17 + 2));
  };
}
// `colour(colours)`, how strong the ink is, how deep it runs down; `more(c, s, line)` paints what stands on the range.
export function hills(line, colour, strong, deep, seed, more) {
  return sheet(WIDE, HIGH, (c, s) => {
    const points = []; for (let x = -4; x <= WIDE + 4; x += 3) points.push([x, line(x)]);
    Object.assign(c, { strokeStyle: colour(s.colours), lineJoin: 'round', lineWidth: 3.2 });
    // Full at the ridge, running out into the paper below; two darker bands are the wet rim.
    for (let d = 0; strong && d < deep; d += 1.5) {
      const rim = 0.5 * Math.exp(-(((d - 7) / 2) ** 2)) + 0.4 * Math.exp(-(((d - 15) / 3) ** 2));
      c.globalAlpha = strong * 0.27 * (1 - d / deep) ** 1.7 * (1 + rim);
      c.beginPath(); points.forEach(([x, y]) => c.lineTo(x, y + d)); c.stroke();
    }
    c.lineCap = 'round'; c.globalAlpha = strong * 0.75; // the dry hairs of the brush on the ridge
    for (let h = 0; h < 9; h += 1) {
      let down = false; c.lineWidth = 0.5 + 0.5 * noise(seed + h); c.beginPath();
      for (const [x, y] of points) {
        if (noise(seed + h * 7.7 + Math.floor((((x + WIDE) % WIDE) + h * 5) / 16)) < 0.18 + h * 0.085) { down = false; continue; }
        if (down) c.lineTo(x, y + h * 0.75 - 1); else c.moveTo(x, y + h * 0.75 - 1);
        down = true;
      }
      c.stroke();
    }
    c.globalAlpha = 1; more?.(c, s, line);
  });
}
