// Backups (backend/app/services/backup.py): the server writes one every night. The Android app keeps copies of them in
// the phone's Downloads (android/.../BackupKeeper.java), locked with the password from Settings › Backup, so the data is
// still there when the server is not. They are files with a date, never the live data: a mistake in the app does not
// spread to them, and nothing goes back by itself. The app looks when it comes to the front and loads what is new.
// Only the first account gets copies, because a backup holds the data of every account.
import { api } from '../api.js';
import { nothingToLose } from '../app-version.js';
import { isDown } from '../connection.js';
import { $, fill } from '../utils/dom.js';
import { busy } from './busy.js';
import { askPhone } from './health-sync.js';
import { showToast } from './toast.js';

const EVERY_MS = 60 * 60 * 1000;
const DAY_MS = 24 * EVERY_MS;
const KEEP_DAYS = 7;
const KEEP_MONTHS = 12;
const PHONE_LATE_DAYS = 7;
const SAID = 'sport-backup-said'; // when the app last spoke up about a backup that is late

let lastLook = 0;
let running = null;

const worksHere = () => Boolean(window.SportShell?.backupWorks?.());
const nameOf = (backup) => backup.name.replace(/\.zip$/, '');
const dayOf = (name) => name.slice(6, 16); // sport-2026-12-30-0310
const dateOf = (name) => new Date(`${dayOf(name)}T${name.slice(17, 19)}:${name.slice(19, 21)}`);

// The newest copy of each of the last days and months that have one stays. Returns the others.
export function tooMany(names) {
  const keep = new Set();
  const sorted = [...names].sort().reverse();
  for (const [length, most] of [[10, KEEP_DAYS], [7, KEEP_MONTHS]]) {
    const newest = new Map();
    sorted.forEach((name) => { if (!newest.has(dayOf(name).slice(0, length))) newest.set(dayOf(name).slice(0, length), name); });
    [...newest.values()].slice(0, most).forEach((name) => keep.add(name));
  }
  return sorted.filter((name) => !keep.has(name));
}

// Brings the newest backup to this phone, when it is not there yet. Returns the names of the copies here.
export function copyToPhone(state) {
  running ??= copy(state).finally(() => { running = null; });
  return running;
}

async function copy(state) {
  let names = await askPhone('backupList');
  if (!state.admin || !state.password || !state.last) return names;
  if (!names.includes(nameOf(state.last))) names = await askPhone('backupLoad', nameOf(state.last));
  for (const name of tooMany(names)) names = await askPhone('backupDrop', name);
  return names;
}

function when(date) {
  const days = Math.round((new Date().setHours(0, 0, 0, 0) - new Date(date).setHours(0, 0, 0, 0)) / DAY_MS);
  if (days <= 0) return `Today, ${date.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}`;
  if (days === 1) return 'Yesterday';
  return date.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', ...(days > 300 && { year: 'numeric' }) });
}

const newestOf = (names) => [...names].sort().at(-1);
const howMany = (n) => (n > 1 ? ` · ${n} kept` : '');

// Settings › Backup
export async function showBackup(root) {
  const page = $(root, '[data-region="backup"]');
  const phone = $(page, '[data-region="backup-phone"]');
  const save = $(page, '[data-action="backup-save"]');
  let state;

  const showPhone = async () => {
    phone.hidden = !worksHere() || !state.admin;
    if (phone.hidden) return;
    if (!state.password) { fill(page, { backupPhone: 'Needs a password' }); return; }
    fill(page, { backupPhone: 'Looking …' });
    let names = [];
    try {
      names = await copyToPhone(state);
      fill(page, { backupPhone: names.length ? when(dateOf(newestOf(names))) + howMany(names.length) : 'None yet' });
    } catch (error) {
      fill(page, { backupPhone: 'Did not work' });
      showToast(`The copy did not come to the phone. ${error.message}`);
    }
  };
  const show = () => {
    const { admin, last, count, late, error, password } = state;
    fill(page, {
      backupServer: last ? when(new Date(last.at)) + howMany(count) : 'None yet',
      backupPassword: password ? 'Set' : 'Not set',
    });
    const warning = $(page, '[data-region="backup-late"]');
    warning.hidden = !late && !error;
    warning.textContent = error ? `The last backup did not work: ${error}` : 'There was no backup for more than three days. Is the worker container running?';
    $(page, '[data-region="backup-other"]').hidden = admin;
    ['backup-password', 'backup-help', 'backup-buttons'].forEach((name) => { $(page, `[data-region="${name}"]`).hidden = !admin; });
    save.hidden = Boolean(window.SportShell) || !password || !last; // the Android app cannot save a file from the page
    if (!save.hidden) save.href = `/api/backup/files/${last.name}`;
    showPhone();
  };

  $(page, '[data-action="backup-now"]').addEventListener('click', async (event) => {
    try {
      state = await busy(event.currentTarget, api.makeBackup);
    } catch (error) {
      showToast(error.message);
      state = await api.getBackup().catch(() => state);
    }
    show();
  });
  const fold = $(page, '[data-region="backup-password"]');
  $(fold, 'form').addEventListener('submit', async (event) => {
    event.preventDefault();
    const field = $(fold, '#backup-password');
    try {
      state = await api.setBackupPassword(field.value);
    } catch (error) {
      showToast(error.message);
      return;
    }
    // The copy that is here still has the password from before: the newest one is loaded again.
    if (worksHere() && state.last) await askPhone('backupDrop', nameOf(state.last)).catch(() => {});
    field.value = '';
    fold.open = false;
    showToast('Password saved. Keep it somewhere else than on the server.');
    show();
  });

  state = await api.getBackup();
  show();
}

// In the background: silent when all is well. Speaks up once a day when there is no backup, or none reaches this phone.
async function look() {
  if (document.visibilityState !== 'visible' || isDown() || Date.now() - lastLook < EVERY_MS) return;
  lastLook = Date.now();
  let state;
  try { state = await api.getBackup(); } catch { return; } // signed out, or no connection
  if (!state.admin) return;
  let problem = state.late ? 'There is no new backup of your data.' : '';
  if (worksHere() && state.password && state.last) {
    let names = null;
    try { names = await copyToPhone(state); } catch { names = await askPhone('backupList').catch(() => null); }
    const newest = names && newestOf(names);
    if (names && (!newest || new Date(state.last.at) - dateOf(newest) > PHONE_LATE_DAYS * DAY_MS)) {
      problem ||= 'The backup does not reach this phone.';
    }
  }
  if (!problem || !nothingToLose() || Date.now() - Number(localStorage.getItem(SAID)) < DAY_MS) return;
  localStorage.setItem(SAID, String(Date.now()));
  showToast(problem, { action: 'Look', onAction: () => { location.hash = '#/settings/backup'; } });
}

export function initPhoneBackup() {
  const soon = () => setTimeout(look, 4000); // the page the user came for goes first
  document.addEventListener('visibilitychange', soon);
  soon();
}
