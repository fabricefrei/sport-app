// The picture on Training's hero card: today's sport as a small moving work of art. One set of movements
// (sport-art/poses.js), three ways to draw them (the owner's picks of 2026-12-23): fine lines that blow in and become a
// person, a flock of birds, a brush circle with a few strokes. A different one each day, in the theme's colours. It moves
// for a few seconds, then comes to rest; a tap plays it again. Nothing is drawn while it is out of sight, and with
// reduced motion it stands still.
import { SPORTS } from './sport-art/poses.js';
import * as stream from './sport-art/stream.js';
import * as flock from './sport-art/flock.js';
import * as brush from './sport-art/brush.js';
import { mix } from './sport-art/drawing.js';

const LOOKS = { stream, flock, brush };
const W = 358; const H = 176; const GROUND = 156; const X = 236; // the card in its own units, and where the person is
const PLAY_S = 8;

// Every day the next one, from the calendar day.
function lookOfDay(date = new Date()) {
  const names = Object.keys(LOOKS); const day = Math.floor((date.getTime() - date.getTimezoneOffset() * 60000) / 86400000);
  return names[day % names.length];
}

// A gym session shows the lift it starts with, as far as the picture knows it.
const LIFTS = [
  ['squat', /squat|lunge|leg press/i], // before "press"
  ['pull', /pull.?up|chin.?up|pull.?down|\brow/i], ['hinge', /deadlift|hinge|good morning|swing|hip thrust|romanian/i],
  ['bench', /bench press|chest press|floor press|push.?up|fly/i], ['press', /shoulder|overhead|military|\bpress/i],
];
function liftOf(exercises = []) {
  for (const { name = '' } of exercises) {
    const lift = LIFTS.find(([, words]) => words.test(name))?.[0];
    if (lift) return lift;
  }
  return 'squat';
}

// Which movement fits a session.
const WORDS = [
  ['ride', /\brid|bike|bik|cycl|velo|rad\b|spin/i], ['swim', /swim|schwimm/i], ['row', /\brow|ruder/i], ['ski', /\bski|langlauf/i],
  ['hike', /hik|wander|mountain/i], ['walk', /walk|spazier/i], ['run', /\brun|jog|lauf/i],
];
export function scene({ kind, sport = '', title = '', exercises = [] } = {}) {
  if (kind === 'strength') return liftOf(exercises);
  if (kind === 'mobility') return 'stretch';
  return WORDS.find(([, words]) => words.test(sport))?.[0] ?? WORDS.find(([, words]) => words.test(title))?.[0] ?? 'other';
}

// The theme's colours as #rrggbb, whatever way the theme writes them.
function readColours(el, c) {
  const css = getComputedStyle(el); const dark = document.documentElement.dataset.mode === 'dark';
  const token = (name) => { c.fillStyle = '#888888'; c.fillStyle = css.getPropertyValue(name).trim(); return c.fillStyle; };
  const paper = mix(token('--hero-from'), token('--hero-to'), dark ? 1 : 0.5);
  return { dark, paper, accent: token('--accent'), endurance: token('--endurance'), mobility: token('--mobility') };
}

// One clock per picture, shared by all copies of the page: Training is built again out of sight on every visit
// (js/router.js), and the new copy goes on exactly where the old one is.
const clocks = new Map();
const inView = new Set(); // the pictures on the screen now
let frame = 0;

function advance(clock, now) {
  const dt = Math.min(0.05, Math.max(0, (now - (clock.last ?? now)) / 1000)); clock.last = now;
  if (!clock.playing) return;
  const { seconds, speed = 0, rest } = SPORTS[clock.name];
  clock.time += dt; clock.played += dt;
  if (clock.played < PLAY_S) { clock.phase = (clock.phase + dt / seconds) % 1; clock.way += speed * dt; return; }
  // Slows down to the moment of the movement that looks best standing still.
  if (!clock.stop) { const left = (rest - clock.phase + 1) % 1; clock.stop = { from: clock.phase, turns: left < 0.55 ? left + 1 : left, at: clock.played }; }
  const { from, turns, at } = clock.stop; const u = Math.min(1, (clock.played - at) / (turns * seconds * 2));
  clock.phase = (from + turns * (2 * u - u * u)) % 1; clock.way += speed * (1 - u) * dt;
  if (u >= 1) clock.playing = false;
}
function play(clock, again = false) {
  if (again) Object.assign(clock, { time: 0, birds: null });
  if (again || !clock.playing) Object.assign(clock, { played: 0, stop: null, playing: true, last: undefined });
  frame ||= requestAnimationFrame(tick);
}
function tick(now) {
  frame = 0;
  for (const clock of new Set([...inView].map((picture) => picture.clock))) advance(clock, now);
  for (const picture of inView) picture.draw();
  if ([...inView].some(({ clock }) => clock.playing)) frame = requestAnimationFrame(tick);
}
// Other colours: the pictures in view are drawn again.
new MutationObserver(() => inView.forEach((picture) => picture.repaint()))
  .observe(document.documentElement, { attributeFilter: ['data-theme', 'data-mode'] });

export function sportArt(root, name, look = lookOfDay()) {
  const canvas = document.createElement('canvas');
  canvas.className = 'sport-art';
  canvas.dataset.picture = `${look} ${name}`; // tells the router whether a fresh copy of the page shows something new
  canvas.setAttribute('aria-hidden', 'true');
  root.replaceChildren(canvas);

  const c = canvas.getContext('2d'); const info = SPORTS[name]; const { draw, FPS } = LOOKS[look];
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const key = canvas.dataset.picture;
  if (still) clocks.delete(key); // a finished picture at once
  if (!clocks.has(key)) clocks.set(key, { name, time: still ? 3 : 0, phase: info.rest, way: 0, played: 0, stop: null, playing: false, birds: null });
  const clock = clocks.get(key);
  let colours = null; let shown = null; let scale = 0;

  const picture = {
    clock,
    draw() {
      const now = FPS ? Math.floor(clock.time * FPS) : null;
      if (FPS && clock.playing && shown === now) return;
      shown = now;
      colours ??= readColours(canvas, c);
      c.setTransform(scale, 0, 0, scale, 0, 0);
      c.clearRect(0, 0, W, H);
      draw({ c, W, H, x: X, ground: GROUND, k: info.size ?? 1.06, colours, info, still, clock, time: clock.time, way: clock.way }, info.pose(clock.phase));
    },
    repaint() { colours = null; shown = null; picture.draw(); },
  };
  // As sharp as the screen, up to three dots a unit.
  const fit = () => {
    const next = Math.min(3, Math.max(1.5, ((canvas.clientWidth || W) / W) * (window.devicePixelRatio || 1)));
    if (next === scale) return;
    scale = next; canvas.width = Math.round(W * scale); canvas.height = Math.round(H * scale);
    picture.repaint();
  };
  fit();
  new ResizeObserver(fit).observe(canvas);
  new IntersectionObserver((entries) => {
    if (!entries.at(-1).isIntersecting) { inView.delete(picture); return; }
    inView.add(picture);
    picture.repaint();
    if (!still) play(clock);
  }).observe(canvas);
  canvas.addEventListener('click', () => { if (!still) play(clock, true); });
}
