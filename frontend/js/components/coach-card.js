// The coach as a card over the page (redesign 2026-12-21, "V2 Karte"): it grows out of where the coach waits,
// the sparkle at the top right (Settings › Coach › Icon at the top, the default) or the round button next to the
// tab bar (Round button). Since 2026-12-26 it stands clearly in front: the page is dimmed, the card takes most of the
// screen, and the keyboard opens with it, right below the message box (`typesFirst`). It opens about the page behind it
// (its name comes from setCoachContext in js/state.js). X, a tap beside it, a swipe down, Escape or a link closes it. Every
// [data-open-coach] element and every #/coach/... address open it; the conversation itself is pages/coach.html +
// js/pages/coach.js, mounted inside. Every movement is one movement (2026-12-22, the owner saw it jerk): it opens
// from the tapped button, grows and shrinks with its content, makes room for the keyboard, and closes from where it is.
import { state, dimBars } from '../state.js';
import { lastKnown } from '../api.js';
import { keyboardHeight, forgetKeyboard } from '../keyboard.js';
import { replaceAddress } from '../back-stack.js';
import { closesOnBack } from './back.js';
import { showToast } from './toast.js';

const still = matchMedia('(prefers-reduced-motion: reduce)');
const GLIDE = 'cubic-bezier(0.22, 1, 0.36, 1)';
const OPEN_MS = 340;
const FIT_MS = 280;
const CLOSE_MS = 220;
const CLOSES_AT = 130; // pulled down this far (px) it closes, a short way for a thumb on a card this tall
const KEYBOARD_MS = 2500; // a keyboard that is not there by then does not come; the first one after a start takes its time

let current = null;
let files = null;

// The card's page, styles and code, loaded once: opening must not wait for them.
function loadFiles() {
  files ??= Promise.all([fetch('pages/coach.html').then((r) => { if (!r.ok) throw new Error('coach.html'); return r.text(); }), import('../pages/coach.js'), ensureStylesheet()])
    .catch((error) => { files = null; throw error; });
  return files;
}

function ensureStylesheet() {
  if (document.getElementById('page-css-coach')) return null;
  const link = Object.assign(document.createElement('link'), { id: 'page-css-coach', rel: 'stylesheet', href: 'css/pages/coach.css' });
  return new Promise((resolve) => {
    link.onload = resolve;
    link.onerror = resolve;
    document.head.append(link);
  });
}

export function warmCoach() {
  if (state.aiMode !== 'manual') loadFiles().catch(() => { /* tried again when it opens */ });
}

// Does the keyboard open with the card? Yes, unless something else comes first: a card that waits for Apply, the two
// ways in of a new user, a question already asked. Told from the copies on the phone, so nothing waits for the server.
async function typesFirst([what]) {
  if (['start', 'approach', 'send'].includes(what)) return false;
  if (what === 'ask') return true;
  const [history, profile, program] = await Promise.all(
    ['/coach/messages', '/profile', '/program'].map((path) => lastKnown(path).catch(() => null)));
  return !cardWaits(history) && !(profile && !profile.approach && !program?.program);
}
// The last message of the conversation carries a card without an answer.
export const cardWaits = (history) => ['approach', 'program', 'proposal', 'changes'].some((k) => history?.at(-1)?.[k]);

export const coachOpen = () => Boolean(current);

export async function openCoach(params = [], { behind } = {}) {
  if (state.aiMode === 'manual') return;
  if (current) return;
  const previousFocus = document.activeElement;
  current = { close() { current = null; } }; // a second tap while the files load opens nothing more
  const mine = current;
  let html;
  let page;
  let types;
  try {
    [[html, page], types] = await Promise.all([loadFiles(), typesFirst(params)]);
  } catch {
    current = null;
    showToast('The coach could not be opened. Check the connection and try again.');
    return;
  }
  if (current !== mine) return;

  const layer = document.createElement('div');
  layer.className = 'coach-layer';
  const card = document.createElement('div');
  card.className = 'coach-card';
  card.dataset.from = state.coachEntry;
  card.setAttribute('role', 'dialog');
  card.setAttribute('aria-modal', 'true');
  card.setAttribute('aria-label', 'Coach');
  layer.append(card);

  let motion = null;
  let closed = false;
  // pull: { pulled, v } when a finger pulled the card down (its way and speed): it goes on down, not back into its button.
  const close = (pull = null) => {
    if (closed) return;
    closed = true;
    current = null;
    window.removeEventListener('hashchange', shut);
    window.removeEventListener('sport:viewport', holdTop);
    fadeBars(0, CLOSE_MS);
    window.SportShell?.setBackPastKeyboard?.(false);
    release();
    document.documentElement.classList.remove('has-coach');
    layer.classList.add('is-closing');
    motion.leave(() => layer.remove(), pull);
    // Opened through an address (#/coach/...): leave the page behind it at its own address.
    if (location.hash.startsWith('#/coach')) replaceAddress(behind || '#/today');
    if (previousFocus?.isConnected && previousFocus !== document.body) previousFocus.focus({ preventScroll: true });
    else document.activeElement?.blur?.(); // the keyboard goes now, not when the card is gone
  };
  const shut = () => close();
  const release = closesOnBack(shut);
  // The phone's back closes the coach also while the keyboard is open (the owner, 2026-12-26). Only the Android app can do
  // that: a browser gives back to the keyboard and does not hear of it.
  window.SportShell?.setBackPastKeyboard?.(true);
  // The keyboard goes (scrolling, its own key, an answer to tap) to make room for reading: the top of the card stays
  // where it is and the card grows down into the free space, it does not slide down (the owner, 2026-12-26).
  let typedAt = 0; // the width of the screen while the keyboard is open; another one means the phone was turned
  const holdTop = () => {
    const open = document.documentElement.classList.contains('keyboard-open');
    if (!open && typedAt === window.innerWidth) card.style.setProperty('--held-top', `${motion.top()}px`);
    else if (open || typedAt) card.style.removeProperty('--held-top');
    typedAt = open ? window.innerWidth : 0;
  };
  current = { close: shut };

  card.innerHTML = `<i class="coach-card__grip" aria-hidden="true"></i>${html}`;
  const x = document.createElement('button');
  x.type = 'button';
  x.className = 'coach-card__close';
  x.setAttribute('aria-label', 'Close');
  x.innerHTML = '<svg class="icon icon--sm" aria-hidden="true"><use href="#i-x"/></svg>';
  x.addEventListener('click', shut);
  card.querySelector('[data-region="tools"]')?.append(x);
  layer.addEventListener('click', (event) => { if (event.target === layer) close(); });
  dragToClose(card, layer, close);
  const button = [...document.querySelectorAll(state.coachEntry === 'button' ? '.coach-fab' : '#view .coach-icon')].find((el) => el.offsetWidth);
  const from = button?.getBoundingClientRect();
  document.body.append(layer);
  document.documentElement.classList.add('has-coach');
  fadeBars(1, 200);
  window.addEventListener('sport:viewport', holdTop); // before the card's own listener, which moves it to its new box

  const ready = page.init(card, params); // draws all it can before its first server answer
  // Whenever the message box gets the focus the card goes above the keyboard's place at once, not only when it is there:
  // else the keyboard cuts off the message box first.
  const input = card.querySelector('#coachx-input');
  input.addEventListener('focus', () => {
    if (closed || !expectKeyboard(layer, () => motion?.fit())) return;
    card.style.removeProperty('--held-top');
    motion?.fit();
  });
  if (types) input.focus({ preventScroll: true });
  motion = moveCard(card, from);
  await ready;
  // Leaving for another screen (a link in the conversation) closes the card. Added after init: the conversation
  // may rewrite its own address on start.
  if (!closed) window.addEventListener('hashchange', shut);
}

export function closeCoach() { current?.close(); }

// The phone's bars are dimmed with the page, in a few steps (the Android app takes one colour at a time).
let barTimer = null;
let barShare = 0;
function fadeBars(to, ms) {
  clearInterval(barTimer);
  const from = barShare;
  const steps = still.matches ? 1 : 5;
  let n = 0;
  const step = () => {
    n += 1;
    barShare = from + ((to - from) * n) / steps;
    dimBars(barShare);
    if (n >= steps) clearInterval(barTimer);
  };
  barTimer = setInterval(step, ms / steps);
  step();
}

// The card stands where it will be above the keyboard, at the height the keyboard had the last time: so the keyboard
// comes up below it and does not push it. Says whether a keyboard is on its way.
function expectKeyboard(layer, settle) {
  const height = matchMedia('(pointer: coarse)').matches && navigator.userActivation?.hasBeenActive !== false ? keyboardHeight() : 0;
  if (!height || layer.classList.contains('is-expecting')) return false;
  layer.classList.add('is-expecting');
  layer.style.setProperty('--kb', `${height}px`);
  const end = () => {
    clearTimeout(timer);
    window.removeEventListener('sport:viewport', check);
    layer.removeEventListener('focusout', left);
    layer.classList.remove('is-expecting');
    layer.style.removeProperty('--kb');
  };
  const check = () => { if (document.documentElement.classList.contains('keyboard-open')) end(); }; // before the card's own listener
  const timer = setTimeout(() => {
    end();
    if (!layer.isConnected || layer.classList.contains('is-closing')) return;
    if (document.activeElement?.id === 'coachx-input') forgetKeyboard();
    settle();
  }, KEYBOARD_MS);
  const left = () => { end(); settle(); }; // something to tap came first: no keyboard after all
  window.addEventListener('sport:viewport', check);
  layer.addEventListener('focusout', left);
  return true;
}

// All movements of the card. Its place and size always come from the styles; when they change (content, keyboard) the
// card glides there from where it is drawn at that moment, also in the middle of another movement.
function moveCard(card, button) {
  const scroller = card.querySelector('[data-region="scroll"]');
  const hangs = card.dataset.from === 'top' && matchMedia('(min-width: 821px)').matches; // held at its top edge, else it stands on its lower one
  const box = () => ({ top: card.offsetTop, height: card.offsetHeight });
  let from = box();
  let to = from;
  let move = null;
  let gone = false;
  let atEnd = false; // kept from the last scroll: once the card is shorter it can no longer be told
  scroller.addEventListener('scroll', () => {
    atEnd = scroller.scrollTop > 0 && scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight < 8;
  }, { passive: true });

  // It comes out of its button and goes back into it.
  const x = button ? button.left + button.width / 2 - card.offsetLeft : card.offsetWidth - 30;
  const y = button ? button.top + button.height / 2 : to.top + (hangs ? -40 : to.height + 50);
  const setOrigin = (top) => { card.style.transformOrigin = `${x}px ${y - top}px`; };
  setOrigin(to.top);
  const appear = still.matches ? null : card.animate(
    [{ scale: 0.3, opacity: 0 }, { opacity: 1, offset: 0.35 }, { scale: 1, opacity: 1 }], { duration: OPEN_MS, easing: GLIDE });

  const drawn = () => {
    const p = move?.playState === 'running' ? move.effect.getComputedTiming().progress ?? 1 : 1;
    return { top: from.top + (to.top - from.top) * p, height: from.height + (to.height - from.height) * p };
  };

  function fit() {
    if (gone || !card.isConnected) return;
    const now = drawn();
    move?.cancel();
    from = now;
    to = box();
    if (still.matches || (Math.abs(from.top - to.top) < 1 && Math.abs(from.height - to.height) < 1)) { from = to; move = null; return; }
    const shift = hangs ? from.top - to.top : from.top + from.height - to.top - to.height;
    move = card.animate(
      [{ height: `${from.height}px`, minHeight: 0, maxHeight: 'none', translate: `0 ${shift}px` }, // its limit has already changed
        { height: `${to.height}px`, minHeight: 0, maxHeight: 'none', translate: '0 0' }],
      { duration: FIT_MS, easing: GLIDE });
    // Shorter while the conversation was scrolled to its end: the latest message stays in view.
    if (atEnd && to.height < from.height) {
      const mine = move;
      const hold = () => {
        scroller.scrollTop = scroller.scrollHeight;
        if (mine.playState === 'running') requestAnimationFrame(hold);
      };
      hold();
    }
  }

  const content = new ResizeObserver(fit);
  card.querySelectorAll('[data-region="thread"], [data-region="composer"]').forEach((el) => content.observe(el));
  window.addEventListener('sport:viewport', fit);

  return {
    fit,
    top: () => to.top, // where it stands, or is on its way to
    // Closing keeps the place and size it is drawn at: the keyboard leaves at the same time and must not move it.
    leave(done, pull = null) {
      const now = drawn();
      const { scale, opacity } = getComputedStyle(card);
      gone = true;
      content.disconnect();
      window.removeEventListener('sport:viewport', fit);
      Object.assign(card.style, { top: `${now.top}px`, bottom: 'auto', height: `${now.height}px`, minHeight: 0, maxHeight: 'none' });
      move?.cancel();
      appear?.cancel();
      setOrigin(now.top);
      if (still.matches) { done(); return; }
      if (pull) { // on its way down already: it keeps the finger's speed
        const way = Math.max(window.innerHeight, window.screen.height) - now.top;
        const ms = Math.min(280, Math.max(140, ((way - pull.pulled) / Math.max(pull.v, 0.1)) * 1.4));
        const slide = card.animate([{ transform: `translateY(${pull.pulled}px)` }, { transform: `translateY(${way}px)` }],
          { duration: ms, easing: 'cubic-bezier(0.3, 0.4, 0.7, 1)', fill: 'forwards' });
        slide.onfinish = done;
        setTimeout(done, ms + 200);
        return;
      }
      const leave = card.animate(
        [{ scale: scale === 'none' ? 1 : scale, opacity }, { opacity, offset: 0.4 }, { scale: 0.3, opacity: 0 }],
        { duration: CLOSE_MS, easing: 'cubic-bezier(0.5, 0, 0.7, 0.6)', fill: 'forwards' });
      leave.onfinish = done;
      setTimeout(done, CLOSE_MS + 200); // a page in the background finishes nothing
    },
  };
}

// The finger pulls the card down by its head, or anywhere while its conversation is at the top: it follows the finger
// from where it lies, the page behind gets its light back on the way, and let go it slides on out of the screen (far
// enough, or fast) or springs back. Touch events and not pointer events: a finger the browser has taken for scrolling
// sends no more of those, and the card stopped after a few pixels.
function dragToClose(card, layer, close) {
  const scroller = card.querySelector('[data-region="scroll"]');
  let s = null;
  card.addEventListener('touchstart', (event) => {
    if (event.touches.length !== 1 || event.target.closest('input, textarea')) { release(false); return; }
    const t = event.touches[0];
    s = { x0: t.clientX, y0: t.clientY, y: t.clientY, at: performance.now(), v: 0, dy: 0, on: false,
      from: new DOMMatrixReadOnly(getComputedStyle(card).transform).m42, // still springing back from the last pull
      inside: scroller.contains(event.target), height: card.offsetHeight };
  }, { passive: true });

  card.addEventListener('touchmove', (event) => {
    if (!s) return;
    if (event.touches.length !== 1) { release(false); return; }
    const t = event.touches[0];
    if (!s.on) {
      const dy = t.clientY - s.y0;
      if (Math.abs(dy) < 6 && Math.abs(t.clientX - s.x0) < 6) return;
      if (dy <= 0 || Math.abs(t.clientX - s.x0) > dy || (s.inside && scroller.scrollTop > 0)) { s = null; return; }
      s.on = true;
      s.y0 = t.clientY; // from here on, so it does not jump by the first pixels
      card.classList.add('is-dragging');
      layer.classList.add('is-dragging');
    }
    if (event.cancelable) event.preventDefault();
    const now = performance.now();
    if (now > s.at) s.v = 0.6 * s.v + 0.4 * ((t.clientY - s.y) / (now - s.at)); // px per ms
    s.y = t.clientY;
    s.at = now;
    s.dy = Math.max(0, s.from + t.clientY - s.y0);
    card.style.setProperty('--drag', `${s.dy}px`);
    layer.style.setProperty('--dim', String(Math.max(0, 1 - s.dy / s.height)));
  }, { passive: false });

  function release(lets) {
    const g = s;
    s = null;
    if (!g?.on) return;
    const v = performance.now() - g.at > 80 ? 0 : g.v; // held still before letting go
    card.classList.remove('is-dragging');
    layer.classList.remove('is-dragging');
    if (lets && v > -0.2 && (g.dy > CLOSES_AT || (v > 0.5 && g.dy > 10))) { close({ pulled: g.dy, v }); return; }
    card.style.removeProperty('--drag'); // springs back
    layer.style.removeProperty('--dim');
  }
  card.addEventListener('touchend', () => release(true));
  card.addEventListener('touchcancel', () => release(false));
}
