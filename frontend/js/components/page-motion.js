// How screens change, the same everywhere (2026-12-23):
// - From one tab to another, or without a place to come from: one page fades into the other where it stands.
// - Opening a screen from a card, a row or a button (owner's pick of 2026-12-22, "card becomes page"): what was tapped
//   grows into the page. Going back, also with the phone's back, shrinks the page into it again.
// Only transforms and opacity move, so the phone's graphics chip does it alone and nothing the page still works on can
// make it stutter. The old screen stays in view, untouched, until the new one is ready (a thin line runs along the top
// if that takes a moment). Phones only; with reduced motion screens just change.
import { clearScrub, tabParts } from './tab-scrub.js';

const phone = matchMedia('(max-width: 820px)');
const still = matchMedia('(prefers-reduced-motion: reduce)');
const FROM = '.timeline__session, .fold-link, .goals__tile, .goals__past-item, a.card, .card--link, .list__item, .more-list a';
const OPEN = { duration: 320, easing: 'cubic-bezier(0.2, 0.9, 0.3, 1)' };
const CLOSE = { duration: 260, easing: 'cubic-bezier(0.3, 0, 0.2, 1)' };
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
    const from = link?.closest(FROM) ?? link;
    tapped = from && !from.matches('.nav__link, [data-back], .back-link')
      ? { hash: link.getAttribute('href'), box: from.getBoundingClientRect(), at: performance.now() } : null;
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
  screen.keeper?.attached(); // router.js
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

const run = (animations, after) => { running = Promise.allSettled(animations.map((x) => x.finished)).then(after); };

// The empty page that grows out of what was tapped, or shrinks back into it: one plain surface under the content.
function surface(box, steps, timing) {
  const el = document.createElement('div');
  el.className = 'view-surface';
  el.setAttribute('aria-hidden', 'true');
  document.body.append(el);
  const small = `translate(${box.left}px, ${box.top}px) scale(${box.width / innerWidth}, ${box.height / innerHeight})`;
  return { el, animation: el.animate(steps(small), { ...timing, fill: 'both' }) };
}

// From one tab to another, as in the Claude app (the owner, 2026-12-22): the old page fades away and the new one fades in
// where it stands; the bar at the top stays. After sliding along the tab bar the old page is gone already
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
  const comes = gone ? heading : heading.filter((el) => !el.matches('.head-add')); // "+ Add" stands in the same place on Training and Plan
  const all = [...content, ...comes].map((el) => el.animate([{ opacity: 0, offset: 0 }], { ...TAB_IN, delay: gone ? 0 : 80 }).finished);
  running = Promise.allSettled(all);
}

// The new screen is in place under the ghost: open it from what was tapped, or fade over.
export function openFromCard(ghost, hash, behind) {
  if (!ghost?.isConnected) return;
  const from = tapped && tapped.hash === hash && tapped.box.width && performance.now() - tapped.at < 8000 ? tapped.box : null;
  tapped = null;
  if (!from) { fade(ghost); return; }
  opened.set(hash, { box: from, from: behind });
  const view = document.getElementById('view');
  ghost.classList.add('is-under');
  view.classList.add('is-moving');
  const { el, animation } = surface(from, (small) => [{ transform: small, opacity: 0 }, { opacity: 1, offset: 0.2 }, { transform: 'none', opacity: 1 }], OPEN);
  run([animation,
    ghost.animate([{ opacity: 1 }, { opacity: 0, offset: 0.3 }, { opacity: 0 }], { duration: OPEN.duration, fill: 'forwards' }),
    view.animate([{ opacity: 0 }, { opacity: 0, offset: 0.2 }, { opacity: 1, offset: 0.65 }, { opacity: 1 }], { duration: OPEN.duration, fill: 'backwards' }),
  ], () => { view.classList.remove('is-moving'); ghost.remove(); el.remove(); });
}

// Back: the screen that is left (the ghost) shrinks into what it came from.
export function closeToCard(ghost, hash) {
  if (!ghost?.isConnected) return;
  const to = opened.get(hash)?.box;
  opened.delete(hash);
  if (!to) { fade(ghost); return; }
  const { el, animation } = surface(to, (small) => [{ transform: 'none', opacity: 1 }, { opacity: 1, offset: 0.6 }, { transform: small, opacity: 0 }], CLOSE);
  ghost.classList.add('is-leaving');
  run([animation, ghost.animate([{ opacity: 1 }, { opacity: 0, offset: 0.35 }, { opacity: 0 }], { duration: CLOSE.duration, fill: 'forwards' })],
    () => { ghost.remove(); el.remove(); });
}

// No place to grow from: the old screen fades away and the new one comes where it stands, as between two tabs.
function fade(ghost) {
  const view = document.getElementById('view');
  view.classList.add('is-moving');
  run([view.animate([{ opacity: 0 }, { opacity: 1 }], { ...TAB_IN, delay: 80 }),
    ghost.animate([{ opacity: 1 }, { opacity: 0 }], TAB_OUT)],
  () => { view.classList.remove('is-moving'); ghost.remove(); });
}
