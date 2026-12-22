// How a detail screen opens (owner's pick of 2026-12-22, "card becomes page"): the tapped card or row grows into the
// screen, and going back shrinks it into the card again. The old screen stays in view, untouched, until the new one
// is ready (a thin line runs along the top if that takes a moment). Links outside a card fade softly. Phones only;
// with reduced motion screens just change.
const phone = matchMedia('(max-width: 820px)');
const still = matchMedia('(prefers-reduced-motion: reduce)');
const FROM = '.timeline__session, .lrow, .goals__tile, .goals__past-item, a.card, .card--link, .list__item, .more-list a';
const RADIUS = 24;
const LINE_AFTER_MS = 200;

const opened = new Map(); // address of a screen -> where on the page behind it was opened
let tapped = null;

export function initPageMotion() {
  document.addEventListener('click', (event) => {
    const link = event.target.closest('a[href^="#/"]');
    const card = link?.closest(FROM);
    tapped = card ? { hash: link.getAttribute('href'), box: card.getBoundingClientRect(), at: performance.now() } : null;
  }, true);
}

// A still picture of the screen that is being left, laid over the page while the next one is built.
export function holdScreen() {
  const view = document.getElementById('view');
  document.querySelectorAll('.view-ghost').forEach((el) => el.remove());
  if (!phone.matches || still.matches || !view?.firstElementChild) return null;
  const ghost = document.createElement('div');
  ghost.className = 'view-ghost';
  ghost.setAttribute('aria-hidden', 'true');
  ghost.inert = true;
  ghost.style.setProperty('--q', getComputedStyle(document.documentElement).getPropertyValue('--q'));
  const copy = view.cloneNode(true);
  copy.removeAttribute('id');
  copy.querySelectorAll('[id]').forEach((el) => el.removeAttribute('id'));
  ghost.append(copy);
  const top = window.scrollY;
  document.body.append(ghost);
  ghost.scrollTop = top;
  return ghost;
}

export function showLoading(on) {
  let line = document.querySelector('.load-line');
  if (!on) { line?.remove(); return; }
  if (line) return;
  line = document.createElement('div');
  line.className = 'load-line';
  line.setAttribute('aria-hidden', 'true');
  document.body.append(line);
}

// Runs a build and shows the thin line while it takes longer than a moment.
export async function withLoading(job) {
  const timer = setTimeout(() => showLoading(true), LINE_AFTER_MS);
  try { return await job(); } finally { clearTimeout(timer); showLoading(false); }
}

const inset = (box, w, h) => `inset(${Math.max(0, box.top)}px ${Math.max(0, w - box.right)}px ${Math.max(0, h - box.bottom)}px ${Math.max(0, box.left)}px round ${RADIUS}px)`;
const done = (animation, after) => animation.finished.then(after, after);

// The new screen is in place under the ghost: open it from the tapped card, or fade the ghost away.
export function openFromCard(ghost, hash) {
  if (!ghost?.isConnected) return;
  const view = document.getElementById('view');
  const from = tapped && tapped.hash === hash && performance.now() - tapped.at < 8000 ? tapped.box : null;
  tapped = null;
  if (!from) { fade(ghost); return; }
  opened.set(hash, from);
  const w = innerWidth;
  const h = Math.max(view.offsetHeight, innerHeight);
  const rest = h - innerHeight; // what is below the screen's edge does not need to move
  ghost.classList.add('is-under');
  view.classList.add('is-opening');
  const card = { top: from.top, right: from.right, bottom: from.bottom + rest, left: from.left };
  done(view.animate([
    { clipPath: inset({ ...card, bottom: from.bottom }, w, h), opacity: 0.4 },
    { opacity: 1, offset: 0.35 },
    { clipPath: `inset(0px 0px ${rest}px 0px round 0px)`, opacity: 1 },
  ], { duration: 400, easing: 'cubic-bezier(0.3, 0.9, 0.3, 1)' }), () => { view.classList.remove('is-opening'); ghost.remove(); });
}

// Back: the screen that is left (the ghost) shrinks into the card it came from.
export function closeToCard(ghost, hash) {
  if (!ghost?.isConnected) return;
  const to = opened.get(hash);
  opened.delete(hash);
  if (!to) { fade(ghost); return; }
  done(ghost.animate([
    { clipPath: 'inset(0px 0px 0px 0px round 0px)', opacity: 1 },
    { opacity: 1, offset: 0.55 },
    { clipPath: inset(to, innerWidth, innerHeight), opacity: 0 },
  ], { duration: 320, easing: 'cubic-bezier(0.4, 0, 0.2, 1)', fill: 'forwards' }), () => ghost.remove());
}

function fade(ghost) {
  done(ghost.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 160, easing: 'ease-out', fill: 'forwards' }), () => ghost.remove());
}
