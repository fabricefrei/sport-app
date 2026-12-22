// A list row that slides left under the finger and shows Delete (3H1, 2026-12-22). A tap on Delete takes the row
// away at once and a toast offers Undo; only then is anything deleted on the server. A long swipe deletes directly.
// With a keyboard the Delete button is reached after the row.
import { showToast } from './toast.js';
import { buzz } from './press.js';
import { $ } from '../utils/dom.js';

const OPEN = 96;
const UNDO_MS = 6500;
let openRow = null;

const close = (li) => { li?.classList.remove('is-open'); li?.style.setProperty('--x', '0px'); if (openRow === li) openRow = null; };

// li: `.swipe` with a `.swipe__delete` button and a `.swipe__row`; remove() deletes on the server; onUndo runs after Undo and when that failed.
export function swipeToDelete(li, { name, remove, onStart, onUndo }) {
  const row = $(li, '.swipe__row');
  const button = $(li, '.swipe__delete');
  let start = null;
  let x = 0;
  let dragged = false;

  const gone = () => {
    close(li);
    li.style.height = `${li.offsetHeight}px`;
    li.getBoundingClientRect(); // the height must stand before it shrinks
    li.classList.add('is-gone');
    let undone = false;
    onStart?.();
    const timer = setTimeout(async () => {
      if (undone) return;
      try { await remove(); } catch (error) { showToast(error.message || 'Could not delete it.'); onUndo?.(); }
    }, UNDO_MS);
    showToast(`${name} deleted.`, { action: 'Undo', onAction: () => {
      undone = true;
      clearTimeout(timer);
      li.classList.remove('is-gone');
      li.style.height = '';
      onUndo?.();
    } });
  };

  row.addEventListener('pointerdown', (event) => {
    if (event.pointerType === 'mouse' && event.button) return;
    start = { x: event.clientX, y: event.clientY, from: li.classList.contains('is-open') ? -OPEN : 0 };
    dragged = false;
  });
  row.addEventListener('pointermove', (event) => {
    if (!start) return;
    const dx = event.clientX - start.x;
    if (!dragged) {
      if (Math.abs(dx) < 8 || Math.abs(dx) < Math.abs(event.clientY - start.y)) return;
      dragged = true;
      if (openRow !== li) close(openRow);
      row.setPointerCapture(event.pointerId);
      li.classList.add('is-moving');
    }
    x = Math.min(0, start.from + dx);
    li.style.setProperty('--x', `${x}px`);
  });
  const end = () => {
    if (!start) return;
    start = null;
    if (!dragged) return;
    li.classList.remove('is-moving');
    if (x < -row.offsetWidth * 0.55) { buzz(20); gone(); return; }
    const open = x < -OPEN / 2;
    li.classList.toggle('is-open', open);
    li.style.setProperty('--x', open ? `${-OPEN}px` : '0px');
    openRow = open ? li : null;
  };
  row.addEventListener('pointerup', end);
  row.addEventListener('pointercancel', end);
  row.addEventListener('dragstart', (event) => event.preventDefault()); // a link would start its own drag
  // The tap that ends a swipe, or closes an open row, must not open the page.
  row.addEventListener('click', (event) => {
    if (dragged || li.classList.contains('is-open')) { event.preventDefault(); event.stopPropagation(); if (!dragged) close(li); }
    dragged = false;
  }, true);
  button.addEventListener('focus', () => { li.classList.add('is-open'); li.style.setProperty('--x', `${-OPEN}px`); });
  button.addEventListener('blur', () => close(li));
  button.addEventListener('click', gone);
}
