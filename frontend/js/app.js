// Entry point: boots the shell and the router.
import { startRouter, goBack, warmScreens } from './router.js';
import { api, lastKnown } from './api.js';
import { loadTheme, setAiMode, state } from './state.js';
import { watchKeyboard } from './keyboard.js';
import { openCoach, warmCoach } from './components/coach-card.js';
import { initTabBar } from './components/tab-bar.js';
import { initPress } from './components/press.js';
import { initScrollFeel } from './components/scroll-feel.js';
import { initHealthExport } from './components/health-export.js';
import { initHealthSync } from './components/health-sync.js';
import { initPhoneBackup } from './components/phone-backup.js';
import { initPhoneWidgets } from './phone-widgets.js';
import { initSegmented } from './components/segmented.js';
import { askForStart, initAhead } from './ahead.js';
import { initKeepReady } from './keep-ready.js';
import { initOfflineNote } from './components/offline-note.js';
import { initOutbox } from './outbox.js';
import { initRun } from './endurance-run.js';
import { initStayAwake } from './stay-awake.js';
import { initAppVersion } from './app-version.js';
import { initAppUpdate } from './components/app-update.js';
import { initPageMotion } from './components/page-motion.js';
import { loadIcons } from './utils/icons.js';
import { setOwnSports } from './utils/sports.js';

loadTheme();
const icons = loadIcons();
initOutbox();
watchKeyboard();
initStayAwake();
initRun();
// Phones only show the app upright (.turn-back in css/layout.css); the shorter side tells them from tablets and computers.
document.documentElement.classList.toggle('is-phone', Math.min(screen.width, screen.height) < 500);
initTabBar();
initPress();
initScrollFeel();
initSegmented();
initPageMotion();
initAhead();
document.addEventListener('click', (event) => {
  const back = event.target.closest('[data-back]');
  if (back) goBack(event);
  // Any "Coach" button opens the coach as a sheet over the current screen; data-open-coach="ask:<text>" prepares a message.
  const coach = event.target.closest('[data-open-coach]');
  if (coach) {
    event.preventDefault();
    const [what, ...rest] = (coach.dataset.openCoach || '').split(':');
    openCoach(what ? [what, rest.join(':')] : []);
  }
});
// The planning mode is stored on the server, so a reload keeps manual mode. The phone knows the last one, so the start does not
// wait for the answer. Not signed in yet: the router sends you to sign in.
askForStart();
const known = await lastKnown('/ai/settings');
const asked = api.getAiSettings().then(({ mode }) => mode, () => null); // no answer: shown on the next screen
setAiMode(known?.mode ?? await asked ?? state.aiMode);
const sports = await lastKnown('/sports');
setOwnSports(sports?.own ?? []);
await icons;
initOfflineNote();
startRouter();
asked.then((mode) => {
  if (!mode || mode === state.aiMode) return;
  setAiMode(mode);
  window.dispatchEvent(new Event('sport:refresh'));
});
api.getSports().then(({ own }) => {
  if (JSON.stringify(own) === JSON.stringify(sports?.own ?? [])) return;
  setOwnSports(own); // added on another phone
  window.dispatchEvent(new Event('sport:refresh'));
}, () => {}); // no answer: those the phone knows
initKeepReady();
initHealthSync();
initHealthExport();
initPhoneBackup();
initPhoneWidgets();
initAppUpdate();
setTimeout(() => { warmCoach(); warmScreens(); }, 1500); // the coach's card and other screens then open without waiting for their files

// Offline cache for the shell (installable PWA). Needs HTTPS or localhost.
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('service-worker.js').catch(() => { /* app works without it */ });
  initAppVersion();
}
