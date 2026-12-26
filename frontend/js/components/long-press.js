// Holding a row or card down does what its menu would (the owner's wish, 2026-12-25): a shortcut, never the only way.
// A right click and the keyboard's menu key do the same. The tap that ends it opens nothing.
import { buzz } from './press.js';

const HOLD_MS = 500;
const SLACK = 10; // px a finger may drift

// The finger that held still lies on the glass when a window has opened under it: its click would hit that window.
function swallowClick() {
  const no = (event) => { event.preventDefault(); event.stopPropagation(); done(); };
  const done = () => {
    window.removeEventListener('click', no, true);
    ['pointerdown', 'keydown'].forEach((what) => window.removeEventListener(what, done, true));
  };
  window.addEventListener('click', no, true);
  ['pointerdown', 'keydown'].forEach((what) => window.addEventListener(what, done, true));
}

// `skip`: what inside the element keeps its own touch (buttons of a card).
export function onLongPress(el, run, { skip = null } = {}) {
  let timer = null;
  let at = null;
  let held = false;
  el.classList.add('can-hold');
  const stop = () => { clearTimeout(timer); timer = null; };
  const go = () => {
    stop();
    if (held) return; // the timer and the browser's menu event both come on Android
    held = true;
    setTimeout(() => { held = false; }, HOLD_MS * 2); // the menu key has no pointerdown
    buzz(20);
    swallowClick();
    run();
  };
  const skips = (event) => skip && event.target.closest(skip);
  el.addEventListener('pointerdown', (event) => {
    stop();
    held = false;
    if (event.button > 0 || event.pointerType === 'mouse' || skips(event)) return;
    at = { x: event.clientX, y: event.clientY };
    timer = setTimeout(go, HOLD_MS);
  });
  el.addEventListener('pointermove', (event) => {
    if (timer && Math.hypot(event.clientX - at.x, event.clientY - at.y) > SLACK) stop();
  });
  ['pointerup', 'pointercancel', 'pointerleave'].forEach((what) => el.addEventListener(what, stop));
  el.addEventListener('contextmenu', (event) => {
    if (skips(event)) return;
    event.preventDefault(); // the browser's own menu for a link
    go();
  });
}
