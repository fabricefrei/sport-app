// The rest between sets (2E2, 2026-12-22): ticking a set starts two minutes (after a hold its own, shorter rest) in a capsule at the bottom, with 15 s
// less or more and an X. When it is over the phone buzzes three times. It counts from the clock, so it stays right
// when the page was in the background; it is only shown on the session screen.
import { buzz } from './press.js';
import { $, $$, clone } from '../utils/dom.js';
import { loadPartial } from '../utils/partials.js';

const REST_MS = 120000;
let rest = null; // { until, total, session }
let bar = null;
let timer;

function clock(ms) {
  const s = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

export function stopRest() {
  rest = null;
  clearInterval(timer);
  const old = bar;
  bar = null;
  if (!old) return;
  old.classList.add('is-closing');
  setTimeout(() => old.remove(), 260);
}

function paint() {
  if (!rest || !bar) return;
  if (!bar.isConnected) { clearInterval(timer); bar = null; return; } // the screen was left; the rest goes on
  const left = rest.until - Date.now();
  if (left <= 0) {
    buzz([120, 80, 120, 80, 120]);
    stopRest();
    return;
  }
  $(bar, '[data-region="left"]').textContent = clock(left);
  bar.style.setProperty('--left', String(Math.min(1, left / rest.total)));
}

async function show(root) {
  await loadPartial('number-pad');
  if (!rest || !root.isConnected) return;
  $$(root, '.rest').forEach((el) => el.remove());
  bar = clone('tpl-rest');
  $$(bar, '[data-by]').forEach((button) => button.addEventListener('click', () => {
    rest.until += Number(button.dataset.by) * 1000;
    rest.total = Math.max(rest.total, rest.until - Date.now());
    paint();
  }));
  $(bar, '[data-action="skip"]').addEventListener('click', stopRest);
  root.append(bar);
  clearInterval(timer);
  timer = setInterval(paint, 250);
  paint();
}

export function startRest(root, session, ms = REST_MS) {
  rest = { until: Date.now() + ms, total: ms, session };
  if (bar?.isConnected) paint();
  else show(root);
}

// Coming back to the session: a rest that still runs shows again.
export function resumeRest(root, session) {
  if (rest?.session === session && rest.until > Date.now()) show(root);
  else if (rest) stopRest();
}
