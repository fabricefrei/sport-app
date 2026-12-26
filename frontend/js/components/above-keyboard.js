// How a window with a text field moves with the keyboard, the same for the coach's card and every other window (the
// owner, 2026-12-26: it jerked). Two parts: `makeRoom` puts the window above the keyboard's place as soon as a field has
// the focus, and `glideBox` turns every change of its place and size into one movement.
import { keyboardHeight, forgetKeyboard } from '../keyboard.js';

const still = matchMedia('(prefers-reduced-motion: reduce)');
export const GLIDE = 'cubic-bezier(0.22, 1, 0.36, 1)';
const FIT_MS = 280;
const KEYBOARD_MS = 2500; // a keyboard that is not there by then does not come; the first one after a start takes its time

// Fields that bring up the keyboard; a date or a time opens a picker of its own.
const TYPED = 'textarea, input:not([type]), input[type="text"], input[type="search"], input[type="password"], input[type="email"], input[type="url"]';
export const isTyped = (el) => el.matches(TYPED) && !el.readOnly && el.inputMode !== 'none';

// The keyboard is on its way: until it is there `--kb` on the window's layer is the height it had the last time, and the
// styles leave that much room at the lower edge. So the keyboard comes up below the window; it neither pushes it nor cuts it
// off. `settle` runs when no keyboard came after all. Says whether one is expected.
export function makeRoom(layer, settle) {
  const height = matchMedia('(pointer: coarse)').matches && navigator.userActivation?.hasBeenActive !== false ? keyboardHeight() : 0;
  if (!height || layer.classList.contains('is-expecting')) return false;
  layer.classList.add('is-expecting');
  layer.style.setProperty('--kb', `${height}px`);
  const end = () => {
    clearTimeout(timer);
    window.removeEventListener('sport:keyboard', end);
    layer.removeEventListener('focusout', left);
    layer.classList.remove('is-expecting');
    layer.style.removeProperty('--kb');
  };
  const timer = setTimeout(() => {
    end();
    if (!layer.isConnected || layer.classList.contains('is-closing')) return;
    if (layer.contains(document.activeElement) && isTyped(document.activeElement)) forgetKeyboard();
    settle();
  }, KEYBOARD_MS);
  const left = (event) => {
    if (event.relatedTarget && isTyped(event.relatedTarget)) return; // on to the next field
    end();
    settle(); // something to tap came first: no keyboard after all
  };
  window.addEventListener('sport:keyboard', end); // it is there: the screen is that much shorter now
  layer.addEventListener('focusout', left);
  return true;
}

// All movements of a window. Its place and size always come from the styles; when they change (content, keyboard) it glides
// there from where it is drawn at that moment, also in the middle of another movement. `anchor`: the part that its styles
// hold in place while its height changes, 0 its top edge, 0.5 its middle, 1 its lower edge. `scroller`: a list that stays at
// its end when the window gets shorter. `fills`: so long after it opened (ms) it only takes its size, its first content comes in.
export function glideBox(card, { anchor = 1, scroller = null, fills = 0 } = {}) {
  const opened = performance.now();
  const box = () => ({ top: card.offsetTop, height: card.offsetHeight });
  let from = box();
  let to = from;
  let move = null;
  let gone = false;
  let atEnd = false; // kept from the last scroll: once the card is shorter it can no longer be told
  scroller?.addEventListener('scroll', () => {
    atEnd = scroller.scrollTop > 0 && scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight < 8;
  }, { passive: true });

  const drawn = () => {
    const p = move?.playState === 'running' ? move.effect.getComputedTiming().progress ?? 1 : 1;
    return { top: from.top + (to.top - from.top) * p, height: from.height + (to.height - from.height) * p };
  };

  // start: where it is drawn, when something else has moved it there (a finger).
  function fit(start = null) {
    if (gone || !card.isConnected) return;
    const now = start?.height ? start : drawn();
    move?.cancel();
    from = now;
    to = box();
    if (still.matches || performance.now() - opened < fills || (Math.abs(from.top - to.top) < 1 && Math.abs(from.height - to.height) < 1)) { from = to; move = null; return; }
    const shift = from.top - to.top + anchor * (from.height - to.height);
    move = card.animate(
      [{ height: `${from.height}px`, minHeight: 0, maxHeight: 'none', translate: `0 ${shift}px` }, // its limit has already changed
        { height: `${to.height}px`, minHeight: 0, maxHeight: 'none', translate: '0 0' }],
      { duration: FIT_MS, easing: GLIDE });
    // Shorter while the list was scrolled to its end: the latest message stays in view.
    if (atEnd && to.height < from.height) {
      const mine = move;
      const hold = () => {
        scroller.scrollTop = scroller.scrollHeight;
        if (mine.playState === 'running') requestAnimationFrame(hold);
      };
      hold();
    }
  }
  const moved = () => fit();
  const content = new ResizeObserver(moved);
  window.addEventListener('sport:viewport', moved);

  return {
    fit,
    top: () => to.top, // where it stands, or is on its way to
    watch: (el) => content.observe(el), // its size changes the window's
    // No more movements; says where it is drawn.
    stop() {
      const now = drawn();
      gone = true;
      content.disconnect();
      window.removeEventListener('sport:viewport', moved);
      move?.cancel();
      return now;
    },
  };
}
