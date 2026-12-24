// Health Connect, the other way (health-sync.js reads): workouts logged in the app are written into the phone's health
// store with an estimate of the active calories, for apps that count them (a health insurer's bonus app). Only the
// Android app can (HealthWriter.java) and only while it is open: when it comes to the front, at most every ten
// minutes, and a moment after something was saved. Nothing may count twice: new recordings are read first, the server
// says what no device recorded and the user wants shared, and the phone leaves out what another app has already.
// It is its own switch, apart from reading, and belongs to one account per phone.
import { getActive } from '../active-session.js';
import { api } from '../api.js';
import { askPhone, healthSupport, myId, syncHealth } from './health-sync.js';

const OWNER = 'healthExportUser';
const EVERY_MS = 10 * 60 * 1000;
const AFTER_SAVE_MS = 5000;
const APPS = {
  'com.garmin.android.apps.connectmobile': 'Garmin Connect', 'com.google.android.apps.fitness': 'Google Fit',
  'com.sec.android.app.shealth': 'Samsung Health', 'com.withings.wiscale2': 'Withings', 'com.fitbit.FitbitMobile': 'Fitbit',
};
let running = null;
let lastRun = 0;

// As healthSupport, and 'old-app' for an APK that can read but not write yet.
export function exportSupport() {
  const support = healthSupport();
  return support === 'ready' && !window.SportShell.healthExport ? 'old-app' : support;
}

export async function exportsHere() {
  const owner = localStorage.getItem(OWNER);
  return exportSupport() === 'ready' && owner !== null && owner === await myId();
}

// Asks for the permission. False when it was refused.
export async function startExport() {
  if (!await askPhone('healthExportAsk')) return false;
  localStorage.setItem(OWNER, await myId());
  return true;
}

// What was written stays: the workouts did happen.
export const stopExport = () => localStorage.removeItem(OWNER);

// { needsWeight } or { shared, kcal, workouts: [{ id, title, day, kcal, state, note }] }; null when this phone does not
// share. `state`: on, off, waiting (for the watch's recording) or recorded (a device or another app has it).
export async function exportWorkouts({ fresh = false } = {}) {
  if (fresh) await running?.catch(() => {}); // the one under way does not know the user's last tap
  running ??= run().finally(() => { running = null; });
  return running;
}

async function run() {
  if (!await exportsHere()) return null;
  lastRun = Date.now();
  if (!await askPhone('healthExportGranted')) throw new Error('Sport may not write to Health Connect any more. Tap On again.');
  await syncHealth().catch(() => {}); // a recording that is new on the phone takes the place of what was ticked off
  const { workouts, ...list } = await api.getHealthExport();
  if (list.needsWeight) return { needsWeight: true };
  const { shared, kcal, leftOut } = await askPhone('healthExport', JSON.stringify(list));
  return { shared, kcal, workouts: workouts.map((w) => (w.name in leftOut
    ? { ...w, state: 'recorded', note: `Already in ${APPS[leftOut[w.name]] ?? 'another app'}` } : w)) };
}

export function exportMessage({ shared, kcal }) {
  return shared ? `Last 4 weeks: ${shared} ${shared === 1 ? 'workout' : 'workouts'}, about ${kcal} active kcal.` : 'Nothing shared yet.';
}

export function initHealthExport() {
  if (exportSupport() !== 'ready') return;
  const quietly = () => {
    if (localStorage.getItem(OWNER) !== null) exportWorkouts().catch(() => {}); // Settings › Connections says what is wrong
  };
  const look = () => {
    if (document.visibilityState === 'visible' && Date.now() - lastRun >= EVERY_MS) quietly();
  };
  let timer;
  window.addEventListener('sport:changed', () => {
    clearTimeout(timer);
    timer = setTimeout(() => { if (!getActive()) quietly(); }, AFTER_SAVE_MS); // not after every set
  });
  document.addEventListener('visibilitychange', look);
  look();
}
