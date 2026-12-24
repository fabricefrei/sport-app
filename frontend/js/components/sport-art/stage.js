// Moves and draws the pictures of Training: which movement is where in its course, and one drawing after the other for as
// long as a picture is in view. Works on any canvas, on the page or in a worker (worker.js), and knows nothing of the page
// itself.
import { painter } from './brush.js';
import { MOVEMENTS } from './words.js';

export const W = 358; export const H = 176; // the card in its own units
const GROUND = 156; const X = 236; // where the person is
const FRAME_MS = 30; // 30 pictures a second on every screen (60, 90 or 120): enough for slow strokes, half the work

const pictures = new Map(); // id -> picture
// One clock per movement, shared by all copies of the page: Training is built again out of sight when something changed
// (js/router.js), and the new copy goes on exactly where the old one is.
const clocks = new Map();
const inView = new Set(); // the pictures on the screen now
let frame = 0;
let drawnAt = 0;

// phase = where in the movement (0 to 1), time = seconds for paint and birds, way = how far the person has come.
function advance(clock, now) {
  const dt = Math.min(0.05, Math.max(0, (now - (clock.last ?? now)) / 1000)); clock.last = now;
  const { seconds, speed = 0 } = MOVEMENTS[clock.name];
  clock.phase = (clock.phase + dt / seconds) % 1; clock.time += dt; clock.way += speed * dt;
}

const moving = () => [...inView].filter((picture) => !picture.still);
function run() { if (moving().length) frame ||= requestAnimationFrame(tick); }

function tick(now) {
  frame = 0;
  if (now - drawnAt >= FRAME_MS) {
    drawnAt = now;
    const shown = moving();
    for (const clock of new Set(shown.map((picture) => picture.clock))) advance(clock, now);
    shown.forEach(draw);
  }
  run();
}

function draw({ c, scale, colours, info, still, clock, paint }) {
  if (!scale || !colours) return;
  c.setTransform(scale, 0, 0, scale, 0, 0);
  c.clearRect(0, 0, W, H);
  paint({ c, W, H, x: X, ground: GROUND, k: (info.size ?? 1) * 1.06, scale, colours, info, still, clock, way: clock.way });
}

// What the page says about its pictures. One entry per message: { do, id, ... }.
const ORDERS = {
  add({ id, canvas, name, still }) {
    const info = MOVEMENTS[name];
    if (still) clocks.delete(name);
    if (!clocks.has(name)) clocks.set(name, { name, time: 0, phase: info.rest, way: 0, pace: 1 });
    pictures.set(id, { canvas, c: canvas.getContext('2d'), info, still, clock: clocks.get(name), paint: painter() });
  },
  // Its colours and its size.
  look({ id, colours, scale }) {
    const picture = pictures.get(id);
    if (!picture) return;
    if (colours) picture.colours = colours;
    if (scale && scale !== picture.scale) {
      picture.scale = scale;
      picture.canvas.width = Math.round(W * scale); picture.canvas.height = Math.round(H * scale);
    }
    draw(picture);
  },
  show({ id, colours, scale }) {
    const picture = pictures.get(id);
    if (!picture) return;
    inView.add(picture);
    ORDERS.look({ id, colours, scale });
    run();
  },
  hide({ id }) { inView.delete(pictures.get(id)); },
  // Painted anew from the first stroke.
  again({ id }) { const picture = pictures.get(id); if (picture && !picture.still) picture.clock.time = 0; },
  drop({ id }) { inView.delete(pictures.get(id)); pictures.delete(id); },
};
export const order = (message) => ORDERS[message.do](message);
