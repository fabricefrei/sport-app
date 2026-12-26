// Fills the copy on the phone with what a day without a connection needs, also what was never opened: the sessions of
// this week and next week with their exercises and drawings, and the exercise library to pick from. Runs while nothing else
// does, one question after the other, and asks only for what the copy lacks or what a change may have made old.
import { loadForLater } from './api.js';
import { getActive } from './active-session.js';
import { isSlow } from './connection.js';
import { copyLeads, recall, tidyCopies } from './phone-copy.js';

const FIRST_MS = 8000;
const AFTER_CHANGE_MS = 20000;
const PLAN_MS = 6 * 3600 * 1000; // sessions and workouts: the coach may have changed them elsewhere
const LIBRARY_MS = 24 * 3600 * 1000;
const seg = encodeURIComponent;

let timer = 0;
let running = false;
let again = false;

const idle = () => new Promise((resolve) => { (window.requestIdleCallback ?? setTimeout)(resolve, { timeout: 2000 }); });
const stop = () => document.hidden || isSlow() || copyLeads() || Boolean(getActive()) || location.hash.startsWith('#/login');

// The answer to `path`, from the copy when that is recent enough. Null: skipped or refused.
async function have(path, maxAge) {
  const copy = await recall(path);
  if (copy && copy.complete !== false && Date.now() - copy.at < maxAge && (maxAge === LIBRARY_MS || !copy.behind)) return JSON.parse(copy.text);
  await idle();
  if (stop()) throw new Error('later');
  try { return JSON.parse(await loadForLater(path)); } catch { return null; }
}

async function fill() {
  const weeks = [await have('/plan/week', PLAN_MS), await have('/plan/week?offset=1', PLAN_MS)];
  const exercises = new Set();
  const swaps = [];
  for (const item of weeks.flatMap((week) => week?.days.flatMap((day) => day.sessions) ?? [])) {
    if (item.detail === 'workout') await have(`/workouts/${seg(item.id)}`, PLAN_MS);
    if (item.detail !== 'session' && item.detail !== 'done') continue;
    const session = await have(`/sessions/${seg(item.id)}`, PLAN_MS);
    await have(`/sessions/${seg(item.id)}/log`, PLAN_MS);
    if (item.detail === 'done') await have(`/sessions/${seg(item.id)}/result`, PLAN_MS);
    session?.exercises.forEach((x) => exercises.add(x.id));
    if (session?.kind === 'strength' && session.status === 'planned') swaps.push(...session.exercises.map((x) => `/sessions/${seg(item.id)}/swaps/${seg(x.id)}`));
  }
  for (const path of ['/gyms', '/body-weight', '/sports', '/program', '/auth/me', '/integrations', '/ai/settings', '/ai/providers', '/profile/availability', '/sample-plans', '/progress', '/progress/goals', '/activities/weeks']) await have(path, PLAN_MS);
  await have('/exercises?limit=600', LIBRARY_MS);
  for (const path of swaps) await have(path, LIBRARY_MS);
  for (const id of exercises) {
    await have(`/exercises/${seg(id)}`, LIBRARY_MS);
    const media = await have(`/exercises/${seg(id)}/media`, LIBRARY_MS);
    await have(`/exercises/media?ids=${seg(id)}`, LIBRARY_MS);
    // The service worker keeps every drawing that was fetched once.
    if (media?.everkinetic) await Promise.all(['relaxation', 'tension'].map((phase) => fetch(`assets/everkinetic/${media.everkinetic.id}-${phase}.svg`))).catch(() => {});
  }
}

async function run() {
  if (running) { again = true; return; }
  if (stop()) return;
  running = true;
  again = false;
  try { await fill(); } catch { /* the next change, or the next time the app comes to the front */ } finally { running = false; }
  if (again) soon(AFTER_CHANGE_MS);
}

function soon(ms) {
  clearTimeout(timer);
  timer = setTimeout(run, ms);
}

export function initKeepReady() {
  tidyCopies();
  soon(FIRST_MS);
  window.addEventListener('sport:changed', () => soon(AFTER_CHANGE_MS));
  window.addEventListener('sport:connection', () => soon(FIRST_MS));
  document.addEventListener('visibilitychange', () => { if (!document.hidden) soon(FIRST_MS); });
}
