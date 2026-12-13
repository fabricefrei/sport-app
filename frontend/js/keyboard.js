// Tracks the visible height of the screen and whether the on-screen keyboard is open.
// --app-h is the height you can actually see (it shrinks while the keyboard is up), so a full-height
// screen such as the Coach fits above the keyboard instead of being pushed off the top.
// html.keyboard-open hides the tab bar only while the keyboard is really there: closing the keyboard
// with the phone's back gesture leaves the focus in the box, and the tab bar must come back anyway.

const root = document.documentElement;
const tallest = new Map(); // tallest height seen per orientation = no keyboard

function editableFocused() {
  const el = document.activeElement;
  return !!el && (el.matches('textarea, input:not([type="checkbox"]):not([type="radio"]):not([type="button"]):not([type="submit"])') || el.isContentEditable);
}

function update() {
  const vv = window.visualViewport;
  const height = vv ? vv.height : window.innerHeight;
  const orientation = window.innerWidth > window.innerHeight + 150 ? 'landscape' : 'portrait';
  const fullHeight = Math.max(window.innerHeight, height);
  if (!editableFocused()) tallest.set(orientation, Math.max(tallest.get(orientation) ?? 0, fullHeight));
  const max = tallest.get(orientation) ?? fullHeight;
  const open = editableFocused() && height < max - 120;
  root.style.setProperty('--app-h', `${Math.round(height)}px`);
  root.classList.toggle('keyboard-open', open);
  // Some browsers scroll the page up to show the box; the Coach fits the visible area, so undo that.
  if (open && document.querySelector('.coachx') && window.scrollY) window.scrollTo(0, 0);
}

export function watchKeyboard() {
  update();
  window.visualViewport?.addEventListener('resize', update);
  window.addEventListener('resize', update);
  document.addEventListener('focusin', () => setTimeout(update, 50));
  document.addEventListener('focusout', () => setTimeout(update, 50));
}
