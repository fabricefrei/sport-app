// A newer version of the Android app (android/.../Updater.java): the shell looks for it when the app opens, loads and
// checks it, then it is offered here with what is new. Only on a tab with nothing running, open or typed. "Later"
// or closing the window keeps quiet for a day; Settings has the button meanwhile, which also searches at any time. In a
// browser, or in an APK from before this, nothing here runs.
import { nothingToLose } from '../app-version.js';
import { $, fill, renderList } from '../utils/dom.js';
import { loadPartial } from '../utils/partials.js';
import { openSheet } from './sheet.js';

const LATER = 'sport-app-update-later'; // { version, at }
const DAY_MS = 24 * 60 * 60 * 1000;

// { version, news } of the version that waits on the phone, or null.
export const waitingUpdate = () => JSON.parse(window.SportShell?.update?.() || 'null');

// "1.0.40", or '' in a browser and in an APK from before it could say so (and could not search either).
export const androidVersion = () => window.SportShell?.version?.() ?? '';

// Asks GitHub now, whenever it was asked last. A newer version is loaded too, so this can take a moment.
export const searchUpdate = () => new Promise((resolve, reject) => {
  window.sportUpdateSearched = (worked) => {
    if (worked) resolve(waitingUpdate());
    else reject(new Error('Could not search for an update. Check the connection and try again.'));
  };
  window.SportShell.searchUpdate();
});

function quiet({ version }) {
  const later = JSON.parse(localStorage.getItem(LATER) || 'null');
  return later?.version === version && Date.now() - later.at < DAY_MS;
}

export async function showUpdate(update) {
  await loadPartial('app-update');
  if (document.querySelector('.sheet-backdrop')) return;
  const { root, close } = openSheet('tpl-app-update', {
    onClose: () => localStorage.setItem(LATER, JSON.stringify({ version: update.version, at: Date.now() })),
  });
  fill(root, { title: `Version ${update.version} is here` });
  const news = update.news.length ? update.news : ['Small improvements.'];
  renderList($(root, '[data-region="news"]'), 'tpl-app-update-line', news.map((line) => ({ line })));
  $(root, '[data-action="install"]').addEventListener('click', () => {
    window.SportShell.installUpdate();
    close();
  });
}

function offer() {
  const update = waitingUpdate();
  if (update && !quiet(update) && nothingToLose()) showUpdate(update).catch(() => { /* no connection: next time */ });
}

export function initAppUpdate() {
  if (!window.SportShell?.update) return;
  window.sportUpdateReady = offer;
  window.addEventListener('hashchange', () => setTimeout(offer, 700)); // once the new screen stands
  setTimeout(offer, 1500);
}
