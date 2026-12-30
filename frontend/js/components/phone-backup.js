// Backups (backend/app/services/backup.py): the server writes one every night. The Android app keeps copies of them in its
// own storage (android/.../BackupKeeper.java), so the data is still there when the server is not (the owner, 2026-12-30:
// simply part of the app, no password; without the app they are gone, the server has them). They are files with a date,
// never the live data: a mistake in the app does not spread to them, and nothing goes back by itself. The app looks when
// it comes to the front and loads what is new. "Export" puts one into a folder, also without a connection; "Import" and
// "Put back" replace everything on the server with a backup, which keeps what was there first.
// Only the first account gets copies, because a backup holds the data of every account.
import { api } from '../api.js';
import { nothingToLose } from '../app-version.js';
import { isDown } from '../connection.js';
import { sendAll } from '../outbox.js';
import { forgetCopies } from '../phone-copy.js';
import { $, fill } from '../utils/dom.js';
import { askTwice } from './ask-twice.js';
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

const worksHere = () => Boolean(window.SportShell?.backupSave); // not in an app from before 1.0.61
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
  if (!state?.admin || !state.last) return names;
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
const count = (n, one, many) => `${n} ${n === 1 ? one : many}`;
const REPLACE = 'Replace everything?';

// Everybody is signed out afterwards, and what this phone kept of the server is no longer true.
async function replaceWithBackup(button, job) {
  if (!await sendAll()) { showToast('Some changes still wait on your phone. Try again once they are sent.'); return; }
  try {
    const { message } = await busy(button, job);
    await forgetCopies();
    location.hash = '#/login';
    showToast(message);
  } catch (error) {
    showToast(error.message);
  }
}

// Settings › Backup
export async function showBackup(root) {
  const page = $(root, '[data-region="backup"]');
  const part = (name) => $(page, `[data-region="backup-${name}"]`);
  const save = $(page, '[data-action="backup-save"]');
  let state = null; // stays null without a connection

  const row = (text, label, bind) => {
    const item = $(root, '#tpl-backup-copy').content.firstElementChild.cloneNode(true);
    $(item, 'span').textContent = text;
    const button = $(item, 'button');
    button.textContent = label;
    button.setAttribute('aria-label', `${label}: ${text}`);
    bind(button);
    return item;
  };

  const showPhone = async () => {
    part('phone').hidden = !window.SportShell || Boolean(state && !state.admin);
    if (part('phone').hidden) return;
    if (!worksHere()) {
      fill(page, { backupPhone: 'Needs an update', backupPhoneHint: 'This version of the app keeps no copies. Settings offers the new one.' });
      return;
    }
    fill(page, { backupPhone: 'Looking …', backupPhoneHint: 'The app fetches the newest one by itself. Export saves one as a file.' });
    let names = [];
    try {
      names = await copyToPhone(state);
      fill(page, { backupPhone: names.length ? when(dateOf(newestOf(names))) + howMany(names.length) : 'None yet' });
    } catch (error) {
      names = await askPhone('backupList').catch(() => []);
      fill(page, { backupPhone: 'Did not work' });
      showToast(`The copy did not come to the phone. ${error.message}`);
    }
    part('copies').replaceChildren(...[...names].sort().reverse().map((name) => row(when(dateOf(name)), 'Export',
      (button) => button.addEventListener('click', () => window.SportShell.backupSave(name)))));
  };
  const show = () => {
    const { admin, last, late, error, kept } = state;
    fill(page, {
      backupServer: last ? when(new Date(last.at)) + howMany(state.count) : 'None yet',
      backupServerHint: admin ? 'Made every night, for every account. Put back replaces everything in the app; what is there now is kept first.'
        : 'Made every night, with your data too. The first account looks after it.',
    });
    part('late').hidden = !late && !error;
    part('late').textContent = error ? `The last backup did not work: ${error}` : 'There was no backup for more than three days. Is the worker container running?';
    part('import').hidden = !admin;
    part('buttons').hidden = !admin;
    part('kept').replaceChildren(...kept.map(({ name, at, before }) => row(
      when(new Date(at)) + ({ update: ', before an update', restore: ', before an import' }[before] ?? ''), 'Put back',
      (button) => askTwice(button, () => replaceWithBackup(button, () => api.putBackupBack(name)), { question: REPLACE }))));
    save.hidden = Boolean(window.SportShell) || !last; // the Android app cannot save a file from the page, but from its copies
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

  const input = $(page, '#backup-file');
  const choose = $(page, '[data-action="backup-choose"]');
  const use = $(page, '[data-action="backup-import"]');
  const inside = $(page, '[data-field="backupFile"]');
  let file = null;
  choose.addEventListener('click', () => input.click());
  input.addEventListener('change', async () => {
    const picked = input.files[0];
    if (!picked) return;
    use.hidden = true;
    inside.hidden = true;
    try {
      const { at, accounts, activities, sets } = await busy(choose, () => api.lookIntoBackup(picked));
      file = picked;
      inside.textContent = `${when(new Date(at))}: ${count(accounts, 'account', 'accounts')}, ${count(activities, 'workout', 'workouts')}, ${count(sets, 'logged set', 'logged sets')}.`;
      inside.hidden = false;
      use.hidden = false;
    } catch (error) {
      showToast(error.message);
    }
    input.value = '';
  });
  askTwice(use, () => replaceWithBackup(use, () => api.importBackup(file)), { question: REPLACE });

  try {
    state = await api.getBackup();
  } catch (error) {
    if (!worksHere() || error.status !== 0) throw error;
    fill(page, { backupServer: 'No connection' }); // the copies here are what one looks for then
    showPhone();
    return;
  }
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
  if (worksHere() && state.last) {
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
