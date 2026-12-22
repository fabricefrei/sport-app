// How screens change. Between tabs one page fades into the other (changeTab). How a detail screen opens (owner's pick of 2026-12-22, "card becomes page"): the tapped card or row grows into the
// screen, and going back shrinks it into the card again. The old screen stays in view, untouched, until the new one
// is ready (a thin line runs along the top if that takes a moment). Links outside a card fade softly. Phones only;
// with reduced motion screens just change.
import { clearScrub, tabParts } from './tab-scrub.js';

const phone = matchMedia('(max-width: 820px)');
const still = matchMedia('(prefers-reduced-motion: reduce)');
const FROM = '.timeline__session, .fold-link, .goals__tile, .goals__past-item, a.card, .card--link, .list__item, .more-list a';
const RADIUS = 24;
const LINE_AFTER_MS = 200;

const opened = new Map(); // address of a screen -> the card it was opened from and the screen that card is on
let tapped = null;
let running = Promise.resolve();

// Resolves when nothing moves: a fresh copy of a screen must not replace it in the middle of its way in.
export const settled = () => running;
// The screen a detail screen was opened from by a card, so leaving for that one closes it.
export const openedFrom = (hash) => opened.get(hash)?.from;
export const animates = () => phone.matches && !still.matches;

export function initPageMotion() {
  document.addEventListener('click', (event) => {
    const link = event.target.closest('a[href^="#/"]');
    const card = link?.closest(FROM);
    tapped = card ? { hash: link.getAttribute('href'), box: card.getBoundingClientRect(), at: performance.now() } : null;
  }, true);
}

// The screen that is left, laid over the page while the next one is built: the screen itself, not a copy, so nothing in
// it loads or draws again.
export function holdScreen(screen, top) {
  document.querySelectorAll('.view-ghost').forEach((el) => el.remove());
  const ghost = document.createElement('div');
  ghost.className = 'view-ghost';
  ghost.setAttribute('aria-hidden', 'true');
  ghost.inert = true;
  if (clearScrub()) ghost.style.opacity = 0; // it had faded away under the finger already
  ghost.append(screen);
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
const run = (animation, after) => { running = animation.finished.then(after, after); };

// From one tab to another, as in the Claude app (the owner, 2026-12-22): the old page fades away and the new one fades in
// where it stands; the island at the top stays. After sliding along the tab bar the old page is gone already
// (tab-scrub.js). The whole tab animation is in these two files.
const TAB_OUT = { duration: 90, easing: 'ease-in', fill: 'forwards' };
const TAB_IN = { duration: 160, easing: 'ease-out', fill: 'backwards' };
export function changeTab(screen, top) {
  const gone = clearScrub();
  if (!animates() || !screen.firstElementChild) return;
  if (!gone) {
    const ghost = holdScreen(screen, top);
    ghost.classList.add('is-tab');
    ghost.animate([{ opacity: 1 }, { opacity: 0 }], TAB_OUT).finished.then(() => ghost.remove(), () => ghost.remove());
  }
  const { content, heading } = tabParts(document.getElementById('view'));
  const all = [...content, ...heading].map((el) => el.animate([{ opacity: 0, offset: 0 }], { ...TAB_IN, delay: gone ? 0 : 80 }).finished);
  running = Promise.allSettled(all);
}

// The new screen is in place under the ghost: open it from the tapped card, or fade the ghost away.
export function openFromCard(ghost, hash, behind) {
  if (!ghost?.isConnected) return;
  const view = document.getElementById('view');
  const from = tapped && tapped.hash === hash && performance.now() - tapped.at < 8000 ? tapped.box : null;
  tapped = null;
  if (!from) { fade(ghost); return; }
  opened.set(hash, { box: from, from: behind });
  const w = innerWidth;
  const h = Math.max(view.offsetHeight, innerHeight);
  const rest = h - innerHeight; // what is below the screen's edge does not need to move
  ghost.classList.add('is-under');
  view.classList.add('is-opening');
  const card = { top: from.top, right: from.right, bottom: from.bottom + rest, left: from.left };
  run(view.animate([
    { clipPath: inset({ ...card, bottom: from.bottom }, w, h), opacity: 0.4 },
    { opacity: 1, offset: 0.35 },
    { clipPath: `inset(0px 0px ${rest}px 0px round 0px)`, opacity: 1 },
  ], { duration: 400, easing: 'cubic-bezier(0.3, 0.9, 0.3, 1)' }), () => { view.classList.remove('is-opening'); ghost.remove(); });
}

// Back: the screen that is left (the ghost) shrinks into the card it came from.
export function closeToCard(ghost, hash) {
  if (!ghost?.isConnected) return;
  const to = opened.get(hash)?.box;
  opened.delete(hash);
  if (!to) { fade(ghost); return; }
  run(ghost.animate([
    { clipPath: 'inset(0px 0px 0px 0px round 0px)', opacity: 1 },
    { opacity: 1, offset: 0.55 },
    { clipPath: inset(to, innerWidth, innerHeight), opacity: 0 },
  ], { duration: 320, easing: 'cubic-bezier(0.4, 0, 0.2, 1)', fill: 'forwards' }), () => ghost.remove());
}

// No card to grow from: the old screen fades quickly, the new one comes up behind it, so the two never read as one.
function fade(ghost) {
  const view = document.getElementById('view');
  view.classList.add('is-moving');
  run(view.animate([{ opacity: 0, transform: 'translateY(14px)' }, { opacity: 1, transform: 'none' }],
    { duration: 280, delay: 60, fill: 'backwards', easing: 'cubic-bezier(0.22, 1, 0.36, 1)' }),
    () => { view.classList.remove('is-moving'); ghost.remove(); });
  ghost.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 130, easing: 'ease-out', fill: 'forwards' });
}
