// A number pad of our own for weights and reps (2C2, 2026-12-22): big keys, a step down and up, and a tick, in a
// floating card at the bottom, so the phone's keyboard never covers the set. A tap on a number opens it, the tick (or
// a tap elsewhere, back, Escape) closes it. Every change goes to `onChange(value)`; null means the field is empty.
import { closesOnBack } from './back.js';
import { buzz } from './press.js';
import { $, $$, clone } from '../utils/dom.js';
import { loadPartial } from '../utils/partials.js';

let current = null;

export function closePad() { current?.(); }

// { value, unit, label, step, decimals, max, onChange, onClose(confirmed) }: confirmed is true when the tick closed it
export async function openPad(field, { value, unit, label, step = 1, decimals = false, max = 1000, onChange, onClose }) {
  await loadPartial('number-pad');
  current?.();
  if (!field.isConnected) return;
  const pad = clone('tpl-number-pad');
  let typed = ''; // what was typed since it opened; the first digit replaces the old number
  let now = value;
  const out = $(pad, '[data-region="value"]');
  const show = () => { out.textContent = typed || (now ?? '–'); };
  const set = (next) => { now = next; show(); onChange(now); };

  $(pad, '[data-region="unit"]').textContent = unit;
  pad.setAttribute('aria-label', label);
  $$(pad, '[data-step]').forEach((button) => {
    const by = Number(button.dataset.step) * step;
    button.textContent = `${by < 0 ? '−' : '+'} ${step}`;
    button.setAttribute('aria-label', `${by < 0 ? 'Minus' : 'Plus'} ${step} ${unit}`);
    button.addEventListener('click', () => {
      typed = '';
      buzz(6);
      set(Math.min(max, Math.max(0, Math.round(((now ?? 0) + by) * 100) / 100)));
    });
  });
  $(pad, '[data-key="."]').disabled = !decimals;

  const press = (key) => {
    if (key === 'ok') { close(true); return; }
    const before = typed;
    if (key === 'back') typed = (typed || String(now ?? '')).slice(0, -1);
    else if (key === '.') {
      if (!decimals || typed.includes('.')) return;
      typed = `${typed || '0'}.`;
    } else if (typed.replace('.', '').length < (decimals ? 5 : 3)) typed += key;
    if (Number(typed) > max) { typed = before; return; } // a digit too many does nothing
    now = typed === '' ? null : Number(typed);
    show();
    if (typed === '') out.textContent = '–';
    onChange(now);
  };
  $$(pad, '[data-key]').forEach((button) => button.addEventListener('click', () => press(button.dataset.key)));
  const onKey = (event) => {
    if (/^\d$/.test(event.key)) press(event.key);
    else if (event.key === '.' || event.key === ',') press('.');
    else if (event.key === 'Backspace') press('back');
    else if (event.key === 'Enter') press('ok');
    else return;
    event.preventDefault();
  };
  const outside = (event) => {
    if (!pad.contains(event.target) && !event.target.closest('[data-pad-field]')) close();
  };

  let closed = false;
  const close = (confirmed = false) => {
    if (closed) return;
    closed = true;
    current = null;
    release();
    document.removeEventListener('keydown', onKey);
    document.removeEventListener('pointerdown', outside);
    window.removeEventListener('hashchange', close);
    document.documentElement.classList.remove('has-pad');
    pad.classList.add('is-closing');
    setTimeout(() => pad.remove(), 240);
    onClose?.(confirmed === true);
  };
  const release = closesOnBack(close);
  current = close;
  document.addEventListener('keydown', onKey);
  document.addEventListener('pointerdown', outside);
  window.addEventListener('hashchange', close);
  show();
  document.body.append(pad);
  document.documentElement.style.setProperty('--pad-h', `${pad.offsetHeight}px`); // the rest capsule sits on top of it
  document.documentElement.classList.add('has-pad');
  // Keep the set in view above the pad.
  requestAnimationFrame(() => {
    const rest = document.querySelector('.rest')?.offsetHeight ?? 0;
    const over = field.getBoundingClientRect().bottom + 24 - (window.innerHeight - pad.offsetHeight - rest - 16);
    if (over > 0) window.scrollBy({ top: over, behavior: 'smooth' });
  });
}
