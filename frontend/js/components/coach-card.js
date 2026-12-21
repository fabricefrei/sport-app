// The coach as a card over the page (redesign 2026-12-21, "V2 Karte"): it grows out of where the coach waits,
// the sparkle at the top right (Settings › Coach › Icon at the top, the default) or the round button next to the
// tab bar (Round button), and the page stays visible around it. It opens about the page behind it (its name and
// chips come from setCoachContext in js/state.js). X, a tap beside it, a swipe down, Escape or a link closes it. Every
// [data-open-coach] element and every #/coach/... address open it; the conversation itself is pages/coach.html +
// js/pages/coach.js, mounted inside.
import { state } from '../state.js';

let current = null;

function ensureStylesheet() {
  if (document.getElementById('page-css-coach')) return;
  const link = Object.assign(document.createElement('link'), { id: 'page-css-coach', rel: 'stylesheet', href: 'css/pages/coach.css' });
  document.head.append(link);
}

export const coachOpen = () => Boolean(current);

export async function openCoach(params = [], { behind } = {}) {
  if (state.aiMode === 'manual') return;
  if (current) return;
  ensureStylesheet();
  const layer = document.createElement('div');
  layer.className = 'coach-layer';
  const card = document.createElement('div');
  card.className = 'coach-card';
  card.dataset.from = state.coachEntry;
  card.setAttribute('role', 'dialog');
  card.setAttribute('aria-modal', 'true');
  card.setAttribute('aria-label', 'Coach');
  layer.append(card);
  const previousFocus = document.activeElement;

  const close = () => {
    if (!current) return;
    current = null;
    window.removeEventListener('hashchange', close);
    document.removeEventListener('keydown', onKey);
    document.documentElement.classList.remove('has-coach');
    card.classList.add('is-closing');
    const gone = () => layer.remove();
    card.addEventListener('animationend', gone, { once: true });
    setTimeout(gone, 300);
    // Opened through an address (#/coach/...): leave the page behind it at its own address.
    if (location.hash.startsWith('#/coach')) location.replace(behind || '#/today');
    else previousFocus?.focus?.();
  };
  const onKey = (event) => { if (event.key === 'Escape') close(); };
  current = { close };

  card.innerHTML = `<i class="coach-card__grip" aria-hidden="true"></i>${await (await fetch('pages/coach.html')).text()}`;
  const x = document.createElement('button');
  x.type = 'button';
  x.className = 'coach-card__close';
  x.setAttribute('aria-label', 'Close');
  x.innerHTML = '<svg class="icon icon--sm" aria-hidden="true"><use href="assets/icons/tabler.svg#x"/></svg>';
  x.addEventListener('click', close);
  card.querySelector('[data-region="tools"]')?.append(x);
  layer.addEventListener('click', (event) => { if (event.target === layer) close(); });
  document.addEventListener('keydown', onKey);
  if (state.coachEntry === 'button') swipeDown(card, close);
  document.body.append(layer);
  document.documentElement.classList.add('has-coach');

  const module = await import('../pages/coach.js');
  await module.init(card, params);
  // Leaving for another screen (a link in the conversation) closes the card. Added after init: the conversation
  // may rewrite its own address on start.
  window.addEventListener('hashchange', close);
}

export function closeCoach() { current?.close(); }

// The card from the round button: pulling it down by its head (or anywhere while its conversation is at the top)
// closes it.
function swipeDown(card, close) {
  let y0 = null;
  let dy = 0;
  card.addEventListener('pointerdown', (event) => {
    if (event.pointerType === 'mouse' || event.target.closest('input, textarea, button, a')) return;
    const scroller = card.querySelector('[data-region="scroll"]');
    if (scroller?.contains(event.target) && scroller.scrollTop > 0) return;
    y0 = event.clientY;
    dy = 0;
  });
  card.addEventListener('pointermove', (event) => {
    if (y0 === null) return;
    dy = event.clientY - y0;
    if (dy > 8) {
      card.classList.add('is-dragging');
      card.style.setProperty('--drag', `${dy}px`);
    }
  });
  const end = () => {
    if (y0 === null) return;
    y0 = null;
    card.classList.remove('is-dragging');
    card.style.removeProperty('--drag');
    if (dy > 70) close();
    dy = 0;
  };
  card.addEventListener('pointerup', end);
  card.addEventListener('pointercancel', end);
}
