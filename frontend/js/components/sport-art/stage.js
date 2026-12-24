// Moves and draws the pictures of Training: which movement is where in its course, and one drawing after the other for as
// long as a picture is in view. Works on any canvas, on the page or in a worker (worker.js), and knows nothing of the page
// itself. How a picture looks is up to its style (styles.js).
import { STYLES } from './styles.js';

export const W = 358; export const H = 176; // the card in its own units
const GROUND = 156; const X = 236; // where the person is
const FRAME_MS = 30; // 30 pictures a second on every screen (60, 90 or 120): enough for slow strokes, half the work
export const SETTLED = 13; // seconds: everything is painted

const pictures = new Map(); // id -> picture
// One clock per style and movement, shared by all copies of the page: Training is built again out of sight when something
// changed (js/router.js), and the new copy goes on exactly where the old one is.
const clocks = new Map();
const inView = new Set(); // the pictures on the screen now
let frame = 0;
let drawnAt = 0;

// time = seconds since the first stroke, rounds = how often the movement was done; what is behind the point is where in it.
function clockOf({ style, name, still, info }) {
  const key = `${style} ${name} ${still}`;
  if (!clocks.has(key)) clocks.set(key, { info, time: still ? SETTLED : 0, rounds: info.rest });
  return clocks.get(key);
}
function advance(clock, now) {
  const dt = Math.min(0.05, Math.max(0, (now - (clock.last ?? now)) / 1000)); clock.last = now;
  clock.time += dt; clock.rounds += dt / clock.info.seconds;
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

function draw({ c, name, style, woman, scale, colours, clock }) {
  if (!scale || !colours) return;
  c.setTransform(scale, 0, 0, scale, 0, 0);
  c.clearRect(0, 0, W, H);
  STYLES[style].paint({
    c, W, H, x: X, ground: GROUND, k: (clock.info.size ?? 1) * 1.06, scale, colours, woman, name, info: clock.info,
    time: clock.time, rounds: clock.rounds, phase: clock.rounds % 1,
  });
}

// What the page says about its pictures. One entry per message: { do, id, ... }.
const ORDERS = {
  add({ id, canvas, name, still }) { pictures.set(id, { canvas, c: canvas.getContext('2d'), name, still }); },
  // Its style, the body, its colours and its size.
  look({ id, style, woman, colours, scale }) {
    const picture = pictures.get(id);
    if (!picture) return;
    if (style && style !== picture.style) {
      picture.style = style; picture.info = STYLES[style].movements[picture.name] ?? STYLES[style].movements.unknown;
      picture.clock = clockOf(picture);
    }
    if (woman !== undefined) picture.woman = woman;
    if (colours) picture.colours = colours;
    if (scale && scale !== picture.scale) {
      picture.scale = scale;
      picture.canvas.width = Math.round(W * scale); picture.canvas.height = Math.round(H * scale);
    }
    draw(picture);
  },
  show({ id, ...look }) {
    const picture = pictures.get(id);
    if (!picture) return;
    inView.add(picture);
    ORDERS.look({ id, ...look });
    run();
  },
  hide({ id }) { inView.delete(pictures.get(id)); },
  // Painted anew from the first stroke.
  again({ id }) { const picture = pictures.get(id); if (picture?.clock && !picture.still) picture.clock.time = 0; },
  drop({ id }) { inView.delete(pictures.get(id)); pictures.delete(id); },
};
export const order = (message) => ORDERS[message.do](message);
