// The picture on Training's hero card: today's sport as a small moving work of art (the owner's pick of 2026-12-23): a
// person painted with one stroke of the brush in a circle that turns into birds, in the theme's colours. What moves is in
// sport-art/: sports.js, ball-sports.js and lifts.js hold the movements, words.js finds the one that fits, brush.js paints
// it and stage.js lets it run. It moves for about ten seconds, then comes to rest; a tap plays it again. Nothing is drawn
// while it is out of sight, and with reduced motion it stands still. The drawing happens in a worker (2026-12-23: on the
// page it took most of every frame, so opening a screen from Training stuttered); a browser without OffscreenCanvas draws
// on the page.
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

// The theme's colours as #rrggbb, whatever way the theme writes them.
let reader = null;
function readColours(el) {
  reader ??= document.createElement('canvas').getContext('2d');
  const css = getComputedStyle(el);
  const token = (name) => { reader.fillStyle = '#888888'; reader.fillStyle = css.getPropertyValue(name).trim(); return reader.fillStyle; };
  const [from, to] = [token('--hero-from'), token('--hero-to')];
  return { dark: document.documentElement.dataset.mode === 'dark', from, to, paper: mix(from, to, 0.5), accent: token('--accent'), partner: token('--partner') };
}

const pictures = new Map(); // id -> { canvas (weak), tell }, until the page a picture is on is gone for good
const gone = new FinalizationRegistry((id) => { pictures.get(id)?.tell({ do: 'drop' }); pictures.delete(id); });

// Other colours: the pictures on the screen are drawn again; the others read theirs when they come into view.
new MutationObserver(() => pictures.forEach(({ canvas, tell }) => {
  const el = canvas.deref();
  if (el?.isConnected) tell({ do: 'look', colours: readColours(el) });
})).observe(document.documentElement, { attributeFilter: ['data-theme', 'data-mode'] });

export async function sportArt(root, name) {
  const canvas = document.createElement('canvas');
  canvas.className = 'sport-art';
  canvas.dataset.picture = name; // tells the router whether a fresh copy of the page shows something new
  canvas.setAttribute('aria-hidden', 'true');
  root.replaceChildren(canvas);

  const { inWorker, tell: send } = await stage();
  const id = (lastId += 1);
  const tell = (message, passed) => send({ id, ...message }, passed);
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  // As sharp as the screen, up to three dots a unit.
  const look = () => ({ colours: readColours(canvas), scale: Math.min(3, Math.max(1.5, ((canvas.clientWidth || W) / W) * (window.devicePixelRatio || 1))) });
  const paper = inWorker ? canvas.transferControlToOffscreen() : canvas;
  tell({ do: 'add', canvas: paper, name, still }, inWorker ? [paper] : undefined);
  pictures.set(id, { canvas: new WeakRef(canvas), tell });
  gone.register(canvas, id);

  new ResizeObserver(() => { if (canvas.clientWidth) tell({ do: 'look', ...look() }); }).observe(canvas);
  new IntersectionObserver((entries) => tell(entries.at(-1).isIntersecting ? { do: 'show', ...look() } : { do: 'hide' })).observe(canvas);
  canvas.addEventListener('click', () => tell({ do: 'again' }));
}
