// One still picture of a movement, for the Android app's home screen widget: white figure, coloured circle, no ground.
// The figure stands to the right; the widget cuts out what fits its size (android/.../WidgetPainter.java knows the measures).
import { painter } from './brush.js';
import { MOVEMENTS } from './words.js';

const W = 384; const H = 176; const SCALE = 3; const FIGURE = 276;
const SETTLED = 13; // seconds: everything is painted and the birds are well on their way
// The moment that says most standing still, where it is not the one the moving picture rests on.
const BEST = { run: 0.5 };

export async function still(name, ring) {
  const info = MOVEMENTS[name]; const canvas = new OffscreenCanvas(W * SCALE, H * SCALE); const c = canvas.getContext('2d');
  const white = '#ffffff';
  c.setTransform(SCALE, 0, 0, SCALE, 0, 0);
  // W is wider than the canvas, so the painter's seal at the right edge stays outside.
  painter()({
    c, W: W + 40, H, x: FIGURE, ground: 156, k: (info.size ?? 1) * 1.06, scale: SCALE, info, still: false, way: 0,
    colours: { dark: true, from: ring, to: ring, paper: ring, accent: white, partner: ring },
    clock: { time: SETTLED, phase: BEST[name] ?? info.rest, pace: 0, way: 0 },
  });
  return canvas.convertToBlob({ type: 'image/png' });
}
