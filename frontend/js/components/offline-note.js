// "Offline · as of 11:32": a quiet line above the tab bar while the server does not answer, saying from when the page in
// view is and how many changes wait to be sent. The session screen has its own line, about its sets.
import { isDown } from '../connection.js';
import { changesWaiting } from '../outbox.js';

const el = document.getElementById('offline-note');
let asOf = null;
let hiddenHere = true;

function when(at) {
  const date = new Date(at);
  const time = date.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
  const day = new Date().setHours(0, 0, 0, 0) - new Date(at).setHours(0, 0, 0, 0);
  if (day <= 0) return time;
  if (day < 1.5 * 86400000) return `yesterday, ${time}`; // a day can have 25 hours
  return date.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' });
}

function draw() {
  const on = isDown() && asOf !== null && !hiddenHere;
  el.classList.toggle('is-visible', on);
  if (!on) return;
  const n = changesWaiting();
  el.querySelector('[data-region="text"]').textContent = `Offline · as of ${when(asOf)}${n ? ` · ${n} waiting` : ''}`;
}

// The router says it for every screen it shows; null: this screen has nothing from the server.
export function showAsOf(at, name = null) {
  asOf = at ?? null;
  if (name) hiddenHere = name === 'session';
  draw();
}

export function initOfflineNote() {
  window.addEventListener('sport:connection', draw);
  window.addEventListener('sport:sets', draw);
}
