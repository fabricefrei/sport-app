// Moves and draws the pictures of Training: which movement is where in its course, and one drawing after the other until
// the movement comes to rest. Works on any canvas, on the page or in a worker (worker.js), and knows nothing of the page
// itself. How a picture looks is up to its style (styles.js).
import { STYLES } from './styles.js';

export const W = 358; export const H = 176; // the card in its own units
const GROUND = 156; const X = 236; // where the person is
const FRAME_MS = 30; // 30 pictures a second on every screen (60, 90 or 120): enough for slow strokes, half the work
export const SETTLED = 13; // seconds: everything is painted
// About five seconds of movement in whole rounds, then the person comes to rest where they began (2026-12-25): a picture
// that never stops pulls the eye away from the plan below it.
const PLAYS = 5; const SLOWS = 0.8; // seconds
const LEFT_MS = 3000; // out of view for longer: it plays once more when it is seen again

const pictures = new Map(); // id -> picture
// One clock per style and movement, shared by all copies of the page: Training is built again out of sight when something
// changed (js/router.js), and the new copy goes on exactly where the old one is.
const clocks = new Map();
const inView = new Set(); // the pictures on the screen now
let frame = 0;
let drawnAt = 0;

// time = seconds since the first stroke, rounds = how often the movement was done; what is behind the point is where in it.
// until = the round in which it comes to rest. A movement that is `once` is a story: it begins at 0 and stays at its rest;
// what lies behind that only leads back to the beginning.
function clockOf({ style, name, still, info }) {
  const key = `${style} ${name} ${still}`;
  if (!clocks.has(key)) clocks.set(key, { info, time: still ? SETTLED : 0, rounds: info.once && !still ? 0 : info.rest, until: info.rest + (info.once ? 0 : turns(info)) });
  return clocks.get(key);
}
const turns = (info) => Math.max(1, Math.floor(PLAYS / info.seconds));
const resting = (clock) => clock.rounds >= clock.until;
function playAgain(clock) {
  const { info, rounds } = clock; clock.last = undefined;
  if (info.once) { clock.rounds = Math.ceil(rounds); clock.until = clock.rounds + info.rest; } else clock.until = Math.ceil(rounds - info.rest) + info.rest + turns(info);
}
function advance(clock, now) {
  const dt = Math.min(0.05, Math.max(0, (now - (clock.last ?? now)) / 1000)); clock.last = now;
  const slow = Math.max(0.1, Math.min(1, ((clock.until - clock.rounds) * clock.info.seconds) / SLOWS)); // it runs out softly
  clock.time += dt * slow; clock.rounds = Math.min(clock.until, clock.rounds + (dt * slow) / clock.info.seconds);
}

const moving = () => [...inView].filter(({ still, clock }) => !still && clock && !resting(clock));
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

const seen = (clock) => [...inView].some((picture) => picture.clock === clock);
function leave(picture) { if (inView.delete(picture) && picture.clock && !seen(picture.clock)) picture.clock.leftAt = performance.now(); }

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
    run(); // another style begins with its first stroke
  },
  show({ id, ...look }) {
    const picture = pictures.get(id);
    if (!picture) return;
    ORDERS.look({ id, ...look });
    // A fresh copy of the page takes over where the old one is; after a while away it plays anew.
    if (picture.clock && !seen(picture.clock) && performance.now() - picture.clock.leftAt > LEFT_MS) playAgain(picture.clock);
    inView.add(picture);
    run();
  },
  hide({ id }) { leave(pictures.get(id)); },
  // Painted anew from the first stroke.
  again({ id }) {
    const { clock, still } = pictures.get(id) ?? {};
    if (!clock || still) return;
    clock.time = 0; playAgain(clock); run();
  },
  drop({ id }) { leave(pictures.get(id)); pictures.delete(id); },
};
export const order = (message) => ORDERS[message.do](message);
