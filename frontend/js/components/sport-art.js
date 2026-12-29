// The picture on Training's hero card: today's sport as a small moving work of art in the theme's colours. Two styles to
// choose from (Settings › Look, state.picture; the owner's picks of 2026-12-24): a landscape of ink with a person painted
// with one stroke of the brush, or a flat landscape in colour. What moves is in sport-art/: words.js finds the movement that
// fits, styles.js names the styles and stage.js lets it run. It moves for about five seconds
// and comes to rest (2026-12-25), waits while it is out of sight or the app is in the background, plays once more when it is
// seen again after a while, and a tap paints it anew. With reduced motion it stands still. The drawing happens in a worker (2026-12-23: on the page it took most of every frame, so opening a screen
// from Training stuttered); a browser without OffscreenCanvas draws on the page.
import { mix } from './sport-art/drawing.js';
import { W, order } from './sport-art/stage.js';

export { scene } from './sport-art/words.js';

const canHandOver = typeof Worker === 'function' && 'transferControlToOffscreen' in HTMLCanvasElement.prototype;
let lastId = 0;
let hand = null;

// Resolves with what takes the orders: the worker, or the same code on the page.
function stage() {
  hand ??= (canHandOver ? startWorker() : Promise.reject(new Error('no worker')))
    .catch(() => ({ inWorker: false, tell: order }));
  return hand;
}
function startWorker() {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./sport-art/worker.js', import.meta.url), { type: 'module' });
    worker.addEventListener('message', () => resolve({ inWorker: true, tell: (message, passed) => worker.postMessage(message, passed) }), { once: true });
    worker.addEventListener('error', reject, { once: true });
  });
}

// The style chosen in Settings, and the body from there for the style that knows man and woman.
const chosen = (own) => ({ style: own ?? document.documentElement.dataset.picture, woman: document.documentElement.dataset.body === 'female' });
// The theme's colours as #rrggbb, whatever way the theme writes them.
let reader = null;
function readColours(el) {
  reader ??= document.createElement('canvas').getContext('2d');
  const css = getComputedStyle(el);
  const token = (name) => { reader.fillStyle = '#888888'; reader.fillStyle = css.getPropertyValue(name).trim(); return reader.fillStyle; };
  const own = (name) => (css.getPropertyValue(name) ? token(name) : null); // only a theme whose person and land differ has them
  const [from, to] = [token('--hero-from'), token('--hero-to')]; const land = own('--art-near');
  const dark = document.documentElement.dataset.mode === 'dark' || Boolean(css.getPropertyValue('--art-night').trim()); // light on dark: at night, or on a card that is dark by day too
  return { dark, from, to, paper: mix(from, to, 0.5), accent: own('--art-person') ?? token('--accent'), partner: token('--partner'), soil: token('--art-land'), ...(land && { land }) };
}

const pictures = new Map(); // id -> { canvas (weak), tell, seen }, until the page a picture is on is gone for good
const gone = new FinalizationRegistry((id) => { pictures.get(id)?.tell({ do: 'drop' }); pictures.delete(id); });

// Other colours or another style: the pictures on the screen are drawn again; the others read theirs when they come into view.
new MutationObserver(() => pictures.forEach(({ canvas, tell, own }) => {
  const el = canvas.deref();
  if (el?.isConnected) tell({ do: 'look', ...chosen(own), colours: readColours(el) });
})).observe(document.documentElement, { attributeFilter: ['data-theme', 'data-mode', 'data-picture', 'data-body'] });

// The app in the background: nothing moves until it is back.
document.addEventListener('visibilitychange', () => pictures.forEach(({ seen, tell }) => {
  if (seen) tell({ do: document.hidden ? 'hide' : 'show' });
}));

// `own` = always this style, whatever is chosen (the choice itself in Settings); `rests` = a picture that never moves.
export async function sportArt(root, name, own = null, { rests = false } = {}) {
  const canvas = document.createElement('canvas');
  canvas.className = 'sport-art';
  canvas.dataset.picture = name; // tells the router whether a fresh copy of the page shows something new
  canvas.setAttribute('aria-hidden', 'true');
  root.replaceChildren(canvas);

  const { inWorker, tell: send } = await stage();
  const id = (lastId += 1);
  const tell = (message, passed) => send({ id, ...message }, passed);
  const still = rests || matchMedia('(prefers-reduced-motion: reduce)').matches;
  // As sharp as the screen, up to three dots a unit.
  const look = () => ({ ...chosen(own), colours: readColours(canvas), scale: Math.min(3, Math.max(1.5, ((canvas.clientWidth || W) / W) * (window.devicePixelRatio || 1))) });
  const paper = inWorker ? canvas.transferControlToOffscreen() : canvas;
  tell({ do: 'add', canvas: paper, name, still }, inWorker ? [paper] : undefined);
  const picture = { canvas: new WeakRef(canvas), tell, own, seen: false };
  pictures.set(id, picture);
  gone.register(canvas, id);

  new ResizeObserver(() => { if (canvas.clientWidth) tell({ do: 'look', ...look() }); }).observe(canvas);
  new IntersectionObserver((entries) => {
    picture.seen = entries.at(-1).isIntersecting;
    tell(picture.seen ? { do: 'show', ...look() } : { do: 'hide' });
  }).observe(canvas);
  canvas.addEventListener('click', () => tell({ do: 'again' }));
}
