// Tracks the visible height of the screen and whether the on-screen keyboard is open.
// --app-h is the height you can actually see (it shrinks while the keyboard is up), so a full-height
// screen such as the Coach fits above the keyboard instead of being pushed off the top.
// html.keyboard-open hides the tab bar only while the keyboard is really there: closing the keyboard
// with the phone's back gesture leaves the focus in the box, and the tab bar must come back anyway. The other way
// round, a box that loses the focus still has the keyboard below it for a moment: everything waits until the screen
// has its height back, so nothing shows above the leaving keyboard and then jumps down.
// How tall the keyboard was the last time is kept (keyboardHeight): the coach's card opens above it before it is there.
// `sport:viewport` on window says that the height or the keyboard changed (windows move along, components/above-keyboard.js);
// `sport:keyboard` right before it that the keyboard has come.

const root = document.documentElement;
const tallest = new Map(); // tallest height seen per orientation = no keyboard
const LEAVES_MS = 700; // a keyboard is gone by then; still less height means the window itself is smaller
let leftAt = -Infinity; // when a box last lost the focus

const HEIGHT_KEY = 'keyboardHeight'; // per orientation
function heights() {
  try { return JSON.parse(localStorage.getItem(HEIGHT_KEY)) ?? {}; } catch { return {}; }
}
function noteHeight(orientation, px) {
  const known = heights();
  if (known[orientation] === px) return;
  try { localStorage.setItem(HEIGHT_KEY, JSON.stringify({ ...known, [orientation]: px })); } catch { /* storage blocked */ }
}
const orientationNow = () => (window.innerWidth > window.innerHeight + 150 ? 'landscape' : 'portrait');

// The last known height of the on-screen keyboard, a third of the screen when none was seen yet, 0 when it is open
// already or did not come the last time.
export const keyboardHeight = () => (root.classList.contains('keyboard-open') ? 0 : heights()[orientationNow()] ?? Math.round(window.innerHeight / 3));
// It did not come (a real keyboard is connected): nothing makes room for it until it shows again.
export const forgetKeyboard = () => noteHeight(orientationNow(), 0);

function editableFocused() {
  const el = document.activeElement;
  return !!el && (el.matches('textarea, input:not([type="checkbox"]):not([type="radio"]):not([type="button"]):not([type="submit"])') || el.isContentEditable);
}

function update() {
  const vv = window.visualViewport;
  const height = vv ? vv.height : window.innerHeight;
  const orientation = orientationNow();
  const fullHeight = Math.max(window.innerHeight, height);
  if (!editableFocused()) tallest.set(orientation, Math.max(tallest.get(orientation) ?? 0, fullHeight));
  const max = tallest.get(orientation) ?? fullHeight;
  const was = root.classList.contains('keyboard-open');
  const leaving = was && performance.now() - leftAt < LEAVES_MS;
  const open = (editableFocused() || leaving) && height < max - 120;
  const appHeight = `${Math.round(height)}px`;
  const changed = open !== was || root.style.getPropertyValue('--app-h') !== appHeight;
  root.style.setProperty('--app-h', appHeight);
  root.classList.toggle('keyboard-open', open);
  if (open && !leaving) noteHeight(orientation, Math.round(max - height));
  // Some browsers scroll the page up to show the box; the Coach fits the visible area, so undo that.
  if (open && document.querySelector('.coachx') && window.scrollY) window.scrollTo(0, 0);
  if (open && !was) window.dispatchEvent(new Event('sport:keyboard'));
  if (changed) window.dispatchEvent(new Event('sport:viewport'));
}

export function watchKeyboard() {
  update();
  window.visualViewport?.addEventListener('resize', update);
  window.addEventListener('resize', update);
  document.addEventListener('focusin', () => setTimeout(update, 50));
  document.addEventListener('focusout', () => {
    leftAt = performance.now();
    setTimeout(update, 50);
    setTimeout(update, LEAVES_MS + 20);
  });
}
