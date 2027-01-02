// The phone does not lock itself while a session runs (gym or stretching), on whichever screen of the app (the owner,
// 2026-12-29). A session somebody forgot to finish must not empty the battery: without a touch for REST_MS the phone may
// lock as usual, the next touch keeps it awake again. The clock of an endurance workout keeps it awake to the end, because
// nobody touches the phone on the way; paused or over it counts as the others.
// The Android app does it itself (SportShell.setStayAwake); a browser has the Screen Wake Lock API (HTTPS only), whose lock
// ends each time the page is out of sight.
import { getActive } from './active-session.js';

const REST_MS = 20 * 60 * 1000;
let wanted = false;
let lock = null; // the browser's lock, or the promise of it
let timer = 0;

async function hold() {
  if (lock || document.hidden || !navigator.wakeLock) return;
  lock = navigator.wakeLock.request('screen');
  try {
    const got = await lock;
    lock = got;
    got.addEventListener('release', () => { if (lock === got) lock = null; });
    if (!wanted) got.release();
  } catch { lock = null; } // the battery is low, or the browser says no: the phone locks as usual
}

function keep(on) {
  wanted = on;
  // Said again with every touch: the shell drops it when a page loads.
  if (window.SportShell?.setStayAwake) window.SportShell.setStayAwake(on);
  else if (on) hold();
  else lock?.release?.();
}

function look() {
  clearTimeout(timer);
  const active = getActive();
  const runs = Boolean(active);
  if (runs && !active.run?.end) timer = setTimeout(() => keep(false), REST_MS);
  keep(runs);
}

// A stretching session goes on without a touch: each new hold counts as one (components/stretch-run.js).
export const stayAwake = look;

export function initStayAwake() {
  window.addEventListener('sport:active', look);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) look(); });
  document.addEventListener('pointerdown', () => { if (getActive()) look(); }, { passive: true });
  look();
}
