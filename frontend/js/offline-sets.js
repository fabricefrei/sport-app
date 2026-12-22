// Sets are kept on the phone until the server has them, so a gym without reception loses nothing (owner's pick of
// 2026-12-22). A tick is written down here first and then sent; without a connection it waits and is sent again on its
// own. The running session is also kept as a copy, so it can be opened again without a connection. Logging a set twice
// is harmless on the server: the last value counts.
import { api } from './api.js';
import { showToast } from './components/toast.js';

const QUEUE = 'sport-app-set-queue';
const COPIES = 'sport-app-session-copy';
const RETRY_MS = 8000;
const LEFT_FOR = 12000; // a request that hangs this long counts as no connection

const read = (key) => { try { return JSON.parse(localStorage.getItem(key)) ?? {}; } catch { return {}; } };
const write = (key, value) => {
  if (Object.keys(value).length) localStorage.setItem(key, JSON.stringify(value));
  else localStorage.removeItem(key);
};

// No answer from the server (offline, or the proxy cannot reach it), unlike an answer that says no.
export const isOffline = (error) => [0, 502, 503, 504].includes(error?.status);

let stamp = 0;
let lastAt = 0;
let trouble = false; // the last try found no connection
let running = null;
let timer = null;
const refused = new Map(); // key -> the server's no, until its caller has seen it

const say = () => window.dispatchEvent(new CustomEvent('sport:sets', { detail: { waiting: waiting() } }));
// True while sets wait here because there is no connection.
export const waiting = () => trouble && Object.keys(read(QUEUE)).length > 0;
export const lastSetAt = () => lastAt;

const keyOf = (session, exercise, set) => [session, exercise, set].join('|');

function keep(session, exercise, set, value) {
  const key = keyOf(session, exercise, set);
  stamp = Math.max(stamp + 1, Date.now());
  lastAt = Date.now();
  refused.delete(key);
  write(QUEUE, { ...read(QUEUE), [key]: { session, exercise, set, value, stamp } });
  if (trouble) say();
  return key;
}

// Writes the set down at once; the promise ends when the server has it or it waits here, and rejects only when the
// server refuses it. value: { weight, reps }, or null to take the set back.
export async function saveSet(session, exercise, set, value) {
  const key = keep(session, exercise, set, value);
  await sendSets();
  const no = refused.get(key);
  if (!no) return;
  refused.delete(key);
  throw no;
}

// Sends what waits, one after the other. Resolves with true when nothing is left.
export function sendSets() {
  running ??= send().finally(() => { running = null; });
  return running;
}

async function send() {
  clearTimeout(timer);
  for (;;) {
    const [key, item] = Object.entries(read(QUEUE))[0] ?? [];
    if (!key) break;
    try {
      const signal = AbortSignal.timeout(LEFT_FOR);
      const log = item.value
        ? await api.logSet(item.session, { exercise: item.exercise, set: item.set, ...item.value }, signal)
        : await api.deleteSet(item.session, item.exercise, item.set, signal);
      if (log?.sets) putCopy(item.session, 'log', log);
    } catch (error) {
      if (isOffline(error) || error?.status === 401) {
        trouble = true;
        timer = setTimeout(sendSets, RETRY_MS);
        say();
        return false;
      }
      refused.set(key, error);
      if (trouble) showToast(`One set could not be saved: ${error.message}`); // its screen may be gone by now
    }
    const queue = read(QUEUE);
    if (queue[key]?.stamp === item.stamp) { delete queue[key]; write(QUEUE, queue); } // changed meanwhile: sent again
  }
  if (trouble) { trouble = false; say(); }
  return true;
}

// The session was stopped: nothing of it is sent any more.
export function dropSets(session) {
  write(QUEUE, Object.fromEntries(Object.entries(read(QUEUE)).filter(([, x]) => x.session !== session)));
}

// The server's log with what still waits here on top.
export function withWaiting(session, log) {
  const mine = Object.values(read(QUEUE)).filter((x) => x.session === session);
  if (!mine.length) return log;
  const rest = log.sets.filter((s) => !mine.some((x) => x.exercise === s.exercise && x.set === s.set));
  return { ...log, sets: [...rest, ...mine.filter((x) => x.value).map((x) => ({ exercise: x.exercise, set: x.set, ...x.value }))] };
}

// Loads something of the running session and keeps a copy; without a connection the copy answers.
export async function withCopy(session, name, load) {
  try {
    const fresh = await load();
    putCopy(session, name, fresh);
    return fresh;
  } catch (error) {
    const copy = read(COPIES);
    if (isOffline(error) && copy.of === session && copy[name]) return copy[name];
    throw error;
  }
}

function putCopy(session, name, value) {
  const copy = read(COPIES);
  try { write(COPIES, { ...(copy.of === session ? copy : { of: session }), [name]: value }); } catch { /* storage is full */ }
}

export function dropCopy() { localStorage.removeItem(COPIES); }

// Someone else signs in on this phone: nothing of the person before may reach their account.
export function setsBelongTo(username) {
  const owner = localStorage.getItem(`${QUEUE}-owner`);
  if (owner !== null && owner !== username) { write(QUEUE, {}); dropCopy(); }
  localStorage.setItem(`${QUEUE}-owner`, username);
}

export function initOfflineSets() {
  window.addEventListener('online', sendSets);
  document.addEventListener('visibilitychange', () => { if (!document.hidden && Object.keys(read(QUEUE)).length) sendSets(); });
  if (Object.keys(read(QUEUE)).length) sendSets();
}
