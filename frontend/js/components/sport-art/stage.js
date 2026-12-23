// Moves and draws the pictures of Training: which movement is where in its course, and one drawing after the other while a
// picture is in view. Works on any canvas, on the page or in a worker (worker.js), and knows nothing of the page itself.
import { painter } from './brush.js';
import { MOVEMENTS } from './words.js';

export const W = 358; export const H = 176; // the card in its own units
const GROUND = 156; const X = 236; // where the person is
const PLAY_S = 10;
const FRAME_MS = 12; // at most about 60 pictures a second, also on a screen that shows 120

const pictures = new Map(); // id -> picture
// One clock per movement, shared by all copies of the page: Training is built again out of sight when something changed
// (js/router.js), and the new copy goes on exactly where the old one is.
const clocks = new Map();
const inView = new Set(); // the pictures on the screen now
let frame = 0;
let drawnAt = 0;

// phase = where in the movement (0 to 1), time = seconds for paint and birds, pace = how fast both go (1, slowing to 0).
function advance(clock, now) {
  const dt = Math.min(0.05, Math.max(0, (now - (clock.last ?? now)) / 1000)); clock.last = now;
  if (!clock.playing) return;
  const { seconds, speed = 0, rest } = MOVEMENTS[clock.name];
  clock.run ??= plan(clock.phase, seconds, rest);
  clock.played += dt;
  const { from, at, soft } = clock.run; const u = Math.min(1, Math.max(0, (clock.played - at) / (2 * soft)));
  clock.phase = (from + (Math.min(clock.played, at) + soft * (2 * u - u * u)) / seconds) % 1; clock.pace = 1 - u;
  if (u >= 1) clock.playing = false;
  clock.time += dt * clock.pace; clock.way += speed * dt * clock.pace;
}

// Ends after about PLAY_S on the moment of the movement that looks best standing still, whatever the movement takes: as
// many whole rounds as fit, at full pace until `at`, then slowing down over the last `soft` seconds' worth of movement.
function plan(from, seconds, rest) {
  const softOf = (way) => Math.min(3, way, Math.max(1, PLAY_S - way));
  const off = (way) => Math.abs(way + softOf(way) - PLAY_S);
  let way = ((rest - from + 1) % 1) * seconds;
  if (way < 2) way += seconds;
  while (off(way + seconds) < off(way)) way += seconds;
  return { from, at: way - softOf(way), soft: softOf(way) };
}

function play(clock, again = false) {
  if (again) clock.time = 0;
  if (again || !clock.playing) Object.assign(clock, { played: 0, pace: 1, run: null, playing: true, last: undefined });
  frame ||= requestAnimationFrame(tick);
}

function tick(now) {
  frame = 0;
  if (now - drawnAt >= FRAME_MS) {
    drawnAt = now;
    for (const clock of new Set([...inView].map((picture) => picture.clock))) advance(clock, now);
    inView.forEach(draw);
  }
  if ([...inView].some(({ clock }) => clock.playing)) frame = requestAnimationFrame(tick);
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
    if (!clocks.has(name)) clocks.set(name, { name, time: 0, phase: info.rest, way: 0, pace: 1, played: 0, run: null, playing: false });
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
    if (!picture.still) play(picture.clock);
  },
  hide({ id }) { inView.delete(pictures.get(id)); },
  again({ id }) { const picture = pictures.get(id); if (picture && !picture.still) play(picture.clock, true); },
  drop({ id }) { inView.delete(pictures.get(id)); pictures.delete(id); },
};
export const order = (message) => ORDERS[message.do](message);
