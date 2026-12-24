// Still pictures of a movement for the Android app's home screen widget, in the widget's colours and in the style chosen
// for Training. They are laid at its right edge (android/.../WidgetPainter.java knows the measures) and run out to the
// left, where the words are.
import { STYLES } from './styles.js';

const W = 480; const H = 176; const SCALE = 2.5; const FIGURE = W - 108;
const SETTLED = 13; // seconds: everything is painted
// The moment that says most standing still, where it is not the one the moving picture rests on.
const BEST = { run: 0.5 };

// `colours` as stage.js has them; `only` = 'place' leaves out the person, who then moves over the picture.
export async function still({ style, name, colours, woman }, only) {
  const canvas = new OffscreenCanvas(W * SCALE, H * SCALE); const c = canvas.getContext('2d');
  const info = STYLES[style].movements[name]; const phase = BEST[name] ?? info.rest;
  c.scale(SCALE, SCALE);
  STYLES[style].paint({ c, W, H, x: FIGURE, ground: 156, k: (info.size ?? 1) * 1.06, scale: SCALE, colours, woman, name, info, time: SETTLED, rounds: phase, phase }, only);
  const fade = c.createLinearGradient(0, 0, W * 0.62, 0);
  for (const [at, strength] of [[0, '00'], [0.3, '26'], [0.65, '66'], [1, 'ff']]) fade.addColorStop(at, `#000000${strength}`);
  c.globalCompositeOperation = 'destination-in'; c.fillStyle = fade; c.fillRect(0, 0, W, H);
  return canvas.convertToBlob({ type: 'image/webp', quality: 0.85 });
}
