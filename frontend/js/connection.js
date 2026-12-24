// Does the server answer? Every call of js/api.js says how it went. When one gets no answer, or none for a while, the
// server is asked with a small question; without an answer the app counts as offline and asks again every few seconds.
// `sport:connection` on window: that changed. While offline the screens show the copy on the phone (js/phone-copy.js).
const AGAIN_MS = 8000;
const DOUBT_MS = 3000; // a slow answer is not no answer: wait this long before asking

let offline = globalThis.navigator?.onLine === false;
let slow = false; // an answer is late; the next answer ends it
let ping = async () => true;
let timer = 0;
let asking = false;

export const isDown = () => offline;
export const isSlow = () => offline || slow;

function set(value) {
  if (offline === value) return;
  offline = value;
  window.dispatchEvent(new CustomEvent('sport:connection', { detail: { offline } }));
}

export function answered() {
  slow = false;
  clearTimeout(timer);
  set(false);
}

export function unanswered() {
  slow = true;
  set(true);
  later(AGAIN_MS);
}

export function late() {
  if (slow) return;
  slow = true;
  later(DOUBT_MS);
}

function later(ms) {
  clearTimeout(timer);
  timer = setTimeout(look, ms);
}

async function look() {
  if (asking || !(offline || slow)) return;
  if (document.hidden) return; // asked when the app comes back
  asking = true;
  try { if (await ping()) answered(); else unanswered(); } finally { asking = false; }
}

// ask: resolves with true when the server answers (js/api.js).
export function watchConnection(ask) {
  ping = ask;
  window.addEventListener('online', look);
  window.addEventListener('offline', unanswered);
  document.addEventListener('visibilitychange', look);
  if (offline) later(AGAIN_MS);
}
