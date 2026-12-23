// The picture on Training's hero card: today's sport as a small moving work of art (the owner's pick of 2026-12-23): a
// person painted with one stroke of the brush in a circle that turns into birds, in the theme's colours. What moves is in
// sport-art/: sports.js, ball-sports.js and lifts.js hold the movements, words.js finds the one that fits, brush.js paints
// it. It moves for about ten seconds, then comes to rest; a tap plays it again. Nothing is drawn while it is out of sight,
// and with reduced motion it stands still.
import { mix } from './sport-art/drawing.js';
import { painter } from './sport-art/brush.js';
import { MOVEMENTS } from './sport-art/words.js';

export { scene } from './sport-art/words.js';

const W = 358; const H = 176; const GROUND = 156; const X = 236; // the card in its own units, and where the person is
const PLAY_S = 10;

// The theme's colours as #rrggbb, whatever way the theme writes them.
function readColours(el, c) {
  const css = getComputedStyle(el);
  const token = (name) => { c.fillStyle = '#888888'; c.fillStyle = css.getPropertyValue(name).trim(); return c.fillStyle; };
  const [from, to] = [token('--hero-from'), token('--hero-to')];
  return { dark: document.documentElement.dataset.mode === 'dark', from, to, paper: mix(from, to, 0.5), accent: token('--accent'), partner: token('--partner') };
}

// One clock per movement, shared by all copies of the page: Training is built again out of sight on every visit
// (js/router.js), and the new copy goes on exactly where the old one is.
const clocks = new Map();
const inView = new Set(); // the pictures on the screen now
let frame = 0;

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
  for (const clock of new Set([...inView].map((picture) => picture.clock))) advance(clock, now);
  for (const picture of inView) picture.draw();
  if ([...inView].some(({ clock }) => clock.playing)) frame = requestAnimationFrame(tick);
}
// Other colours: the pictures in view are drawn again.
new MutationObserver(() => inView.forEach((picture) => picture.repaint()))
  .observe(document.documentElement, { attributeFilter: ['data-theme', 'data-mode'] });

export function sportArt(root, name) {
  const canvas = document.createElement('canvas');
  canvas.className = 'sport-art';
  canvas.dataset.picture = name; // tells the router whether a fresh copy of the page shows something new
  canvas.setAttribute('aria-hidden', 'true');
  root.replaceChildren(canvas);

  const c = canvas.getContext('2d'); const info = MOVEMENTS[name]; const paint = painter();
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (still) clocks.delete(name);
  if (!clocks.has(name)) clocks.set(name, { name, time: 0, phase: info.rest, way: 0, pace: 1, played: 0, run: null, playing: false });
  const clock = clocks.get(name);
  let colours = null; let scale = 0;

  const picture = {
    clock,
    draw() {
      colours ??= readColours(canvas, c);
      c.setTransform(scale, 0, 0, scale, 0, 0);
      c.clearRect(0, 0, W, H);
      paint({ c, W, H, x: X, ground: GROUND, k: (info.size ?? 1) * 1.06, scale, colours, info, still, clock, way: clock.way });
    },
    repaint() { colours = null; picture.draw(); },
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
