// Health Connect: workouts other watches and apps put into the phone's health store. Only the Android app can read
// it (window.SportShell, android/.../HealthReader.java) and only while it is open, so the app looks whenever it comes
// to the front, at most every ten minutes, and on pull to refresh. The server says which recordings are new; only
// those are read in full and sent, one by one.
// Which account a phone belongs to is kept on the phone: someone else signing in there does not get the workouts.
import { api } from '../api.js';
import { showToast } from './toast.js';

const OWNER = 'healthConnectUser';
const EVERY_MS = 10 * 60 * 1000;
const ANSWER_MS = 5 * 60 * 1000; // the permission screen waits for a person
const waiting = new Map();
let calls = 0;
let running = null;
let lastRun = 0;

window.sportHealthReply = (id, reply) => {
  const call = waiting.get(id);
  if (!call) return;
  waiting.delete(id);
  clearTimeout(call.timer);
  if ('error' in reply) call.reject(new Error(reply.error || 'Health Connect did not answer.'));
  else call.resolve(reply.value);
};

export function askPhone(method, ...args) {
  return new Promise((resolve, reject) => {
    calls += 1;
    const id = String(calls);
    const timer = setTimeout(() => window.sportHealthReply(id, { error: 'Health Connect did not answer.' }), ANSWER_MS);
    waiting.set(id, { resolve, reject, timer });
    window.SportShell[method](id, ...args);
  });
}

// 'ready', or why not: 'browser' (not the Android app), 'old-app' (an APK that cannot do it on this phone yet),
// 'missing' (Android 9 to 13, where Health Connect is an app of its own, not installed or too old), 'old-android'.
export function healthSupport() {
  if (!window.SportShell) return 'browser';
  if (window.SportShell.healthStatus) return { ready: 'ready', missing: 'missing' }[window.SportShell.healthStatus()] ?? 'old-android';
  return window.SportShell.healthAvailable?.() ? 'ready' : 'old-app'; // up to 1.0.43 it needed Android 14
}

export const myId = async () => String((await api.getMe()).user.id);

// Whether this phone sends its workouts to the account that is signed in.
export async function healthConnectedHere() {
  const owner = localStorage.getItem(OWNER);
  return healthSupport() === 'ready' && owner !== null && owner === await myId();
}

// Asks for the permission, then connects. Returns the integrations, or null when the permission was refused.
export async function connectHealth() {
  if (!await askPhone('healthAsk')) return null;
  const items = await api.connectHealth();
  localStorage.setItem(OWNER, await myId());
  return items;
}

export async function disconnectHealth() {
  const items = await api.disconnectHealth();
  localStorage.removeItem(OWNER);
  return items;
}

export const openHealthSettings = () => window.SportShell.healthSettings();
export const installHealth = () => window.SportShell.healthInstall();

// Sends what is new. Returns { imported: [{ title, minutes, matched }], failed } or null when this phone is not connected.
export function syncHealth() {
  running ??= run().finally(() => { running = null; });
  return running;
}

async function run() {
  if (!await healthConnectedHere()) return null;
  lastRun = Date.now();
  if (!await askPhone('healthGranted')) throw new Error('Sport may not read your workouts any more. Connect Health Connect again in Settings.');
  const sessions = await askPhone('healthList');
  let ids;
  try {
    ({ ids } = await api.getWantedFromHealth(sessions));
  } catch (error) {
    if (error.status !== 409) throw error;
    localStorage.removeItem(OWNER); // disconnected on another device
    return null;
  }
  const imported = [];
  let failed = 0;
  for (const id of ids) {
    try {
      const result = await api.importFromHealth(await askPhone('healthDetails', id));
      if (result.imported) imported.push(result);
    } catch {
      failed += 1; // the next sync tries it again; the others still go through
    }
  }
  return { imported, failed };
}

export function healthMessage({ imported, failed }) {
  const missed = failed ? ` ${failed} could not be read; the next sync tries again.` : '';
  if (!imported.length) return failed ? missed.trim() : 'Nothing new in Health Connect.';
  if (imported.length > 1) return `${imported.length} workouts imported from Health Connect.${missed}`;
  const [one] = imported;
  return `Imported: ${one.title}, ${one.minutes} min${one.matched ? `, counts for ${one.matched}` : ''}.${missed}`;
}

// In the background: speaks up only when something came in, and shows it on the tab that is open.
export async function syncHealthQuietly() {
  let result = null;
  try { result = await syncHealth(); } catch { return; } // Settings › Connections shows when it last worked
  if (!result?.imported.length) return;
  showToast(healthMessage(result));
  const shell = document.getElementById('shell').classList;
  // Never rebuild a screen someone may be typing in.
  if (!shell.contains('is-detail') && !shell.contains('is-bare') && !document.documentElement.classList.contains('has-coach')) {
    window.dispatchEvent(new Event('sport:refresh'));
  }
}

export function initHealthSync() {
  if (!window.SportShell) return; // not ready yet may change: Health Connect can be installed while this is open
  const look = () => {
    if (document.visibilityState !== 'visible' || localStorage.getItem(OWNER) === null) return;
    if (Date.now() - lastRun >= EVERY_MS) syncHealthQuietly();
  };
  document.addEventListener('visibilitychange', look);
  look();
}
